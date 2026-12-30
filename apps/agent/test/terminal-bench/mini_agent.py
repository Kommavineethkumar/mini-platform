"""Mini's agent as a Harbor agent: the loop runs on the host, its tools only in the task's VM."""

import asyncio
import json
import os
import signal
from pathlib import Path
from typing import override

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

# Each version of the harness is a bundle of its own, so a run in progress never changes under way.
BRIDGE = Path(os.environ.get("MINI_BENCH_BRIDGE") or Path(__file__).parent / ".build" / "bridge.mjs")
# More than any tool shows; a command that floods its output must not fill this computer's memory or disk.
MOST_OUTPUT = 1024 * 1024
# The bridge gets these and nothing else of the person's environment. The VM gets none of it.
PASSED = ("PATH", "HOME", "TMPDIR", "CODEX_HOME", "ANTHROPIC_API_KEY", "HARNESS_EVAL_CODEX_MODEL", "HARNESS_EVAL_CODEX_EFFORT", "MINI_BENCH_OLLAMA_URL")


class MiniAgent(BaseAgent):
    @staticmethod
    @override
    def name() -> str:
        return "mini"

    @override
    def version(self) -> str:
        return os.environ.get("MINI_BENCH_COMMIT", "unknown")

    @override
    async def setup(self, environment: BaseEnvironment) -> None:
        if not BRIDGE.exists():
            raise RuntimeError("The bridge is not built. Start with run.mjs.")

    @override
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        where = await environment.exec("pwd")
        logs = Path(self.logs_dir)
        job = logs / "job.json"
        job.write_text(json.dumps({
            "instruction": instruction,
            "workspace": (where.stdout or "/").strip(),
            "log": str(logs / "mini.jsonl"),
            "backend": os.environ.get("MINI_BENCH_BACKEND", "codex"),
            "model": os.environ.get("MINI_BENCH_MODEL") or os.environ.get("HARNESS_EVAL_CODEX_MODEL", "gpt-6-astra"),
            "maxSteps": int(os.environ.get("MINI_BENCH_MAX_STEPS", "100")),
            # The real window, as the host tells the Agent. Without it Mini never shrinks or compacts.
            "contextWindow": int(os.environ["MINI_BENCH_WINDOW"]),
            "tokenBudget": int(os.environ["MINI_BENCH_TOKENS"]),
            # The task's own time limit is the one that counts; Harbor keeps it.
            "deadlineSec": int(os.environ.get("MINI_BENCH_DEADLINE", "14400")),
        }))
        with (logs / "bridge.stderr.txt").open("wb") as stderr:
            node = await asyncio.create_subprocess_exec(
                "node", str(BRIDGE), str(job),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=stderr,
                env={k: os.environ[k] for k in PASSED if k in os.environ},
                limit=64 * 1024 * 1024, start_new_session=True,
            )
            running: set[asyncio.Task] = set()
            summary = None
            try:
                while line := await node.stdout.readline():
                    message = json.loads(line)
                    if "done" in message:
                        summary = message["done"]
                        break
                    task = asyncio.create_task(self._answer(node, environment, message))
                    running.add(task)
                    task.add_done_callback(running.discard)
                await node.wait()
            finally:
                for task in running:
                    task.cancel()
                if node.returncode is None:
                    os.killpg(node.pid, signal.SIGKILL)
                    await node.wait()
        if summary is None:
            raise RuntimeError(f"Mini's loop ended early (exit {node.returncode}); see bridge.stderr.txt")
        context.n_input_tokens = summary["inputTokens"]
        context.n_output_tokens = summary["outputTokens"]
        context.metadata = summary

    async def _answer(self, node, environment: BaseEnvironment, message: dict) -> None:
        try:
            r = await environment.exec(message["cmd"], timeout_sec=message["timeout"])
            answer = {"code": r.return_code, "stdout": (r.stdout or "")[:MOST_OUTPUT], "stderr": (r.stderr or "")[:MOST_OUTPUT]}
        except Exception as error:  # a timeout or a broken VM is an answer the agent has to handle
            answer = {"code": 124, "stdout": "", "stderr": str(error)[-2000:]}
        node.stdin.write((json.dumps({"id": message["id"], **answer}) + "\n").encode())
        await node.stdin.drain()

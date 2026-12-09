import sys
s = sys.stdin.buffer.read()
if sys.argv[1] == 'parts':
    pairs = [
        (b'import { copyText, replyText } from "./copy";', b'import { copyText, replyText } from "./copy";\nimport { ChatAnswerShare } from "./ChatAnswerShare";'),
        (b'export interface RunHooks {', b'export interface RunHooks {\n  shareAnswer?: boolean;'),
        (b'onApplyFix, onForkFromRun }: { run: Run;', b'onApplyFix, onForkFromRun, shareAnswer }: { run: Run;'),
        (b'          {reply && <IconSwapButton icon="copy"', b'          {shareAnswer && !compact && !live && <ChatAnswerShare run={run} c={c} />}\n          {reply && <IconSwapButton icon="copy"'),
    ]
else:
    extra = b" && !replay && !scrubbing" if b"const [scrubbing," in s or b"<ReplayScrubber" in s else b""
    pairs = [(b'<LiveRunBody runId={it.runId} c={c} by={actor}', b'<LiveRunBody runId={it.runId} c={c} by={actor} shareAnswer={!conv.bot && !conv.mailOf' + extra + b'}')]
for old,new in pairs:
    assert s.count(old) == 1, old
    s = s.replace(old,new,1)
sys.stdout.buffer.write(s)

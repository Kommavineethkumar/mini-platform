"""Harbor's Apple microVM, for the official task images, which exist for Intel only."""
from harbor.environments.apple_container import AppleContainerEnvironment

# The VM's own resolver forwards to this Mac's. Where that is a local proxy (127.0.x.x) every lookup
# fails, the verifier cannot fetch its test tools, and even the reference solution scores 0.
DNS = ("--dns", "1.1.1.1", "--dns", "8.8.8.8")


class IntelMicroVM(AppleContainerEnvironment):
    async def _run_container_command(self, args, *rest, **options):
        if args[0] == "run":
            args = ["run", "--platform", "linux/amd64", "--rosetta", *DNS, *args[1:]]
        elif args[0] == "build":
            args = ["build", "--platform", "linux/amd64", *DNS, *args[1:]]
        return await super()._run_container_command(args, *rest, **options)

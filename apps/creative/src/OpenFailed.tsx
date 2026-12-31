// The line that says a room could not be opened, with the way to try it again when that may help.
import { Banner, Button, ErrorNote } from "@mini/kit";

export function OpenFailed({ error, retry }: { error: string; retry?: () => void }) {
  if (!retry) return <ErrorNote error={error} />;
  return <Banner class="creative-notice" tone="danger" role="alert" action={<Button size="sm" onClick={retry}>Try again</Button>}>{error}</Banner>;
}

// The room the missed notices count asks for in the sidebar's footer (frame/TideLine.tsx), in CSS px. The footer keeps that much
// free between Settings and the account button, so the count never lies on either. 0 while the count is not in the footer.
import { signal } from "@preact/signals";

export const tideRoom = signal(0);

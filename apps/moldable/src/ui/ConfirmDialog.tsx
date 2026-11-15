import { Button, Dialog } from "@mini/kit";

export function ConfirmDialog({ title, message, confirm, onConfirm, onCancel }: { title: string; message: string; confirm: string; onConfirm(): void; onCancel(): void }) {
  return (
    <Dialog title={title} width={400} onClose={onCancel}
      footer={<><Button onClick={onCancel}>Cancel</Button><Button kind="danger" onClick={onConfirm}>{confirm}</Button></>}>
      <p class="sf-p">{message}</p>
    </Dialog>
  );
}

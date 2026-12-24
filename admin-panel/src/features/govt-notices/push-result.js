import { toast } from "sonner";

/** Tells the admin whether app users were notified. `push` is null when nothing was published. */
export function showPushResult(push) {
  if (!push) return;
  if (push.status === "SENT") toast.success(push.message);
  else if (push.status === "FAILED") toast.error(push.message);
  else toast.info(push.message);
}

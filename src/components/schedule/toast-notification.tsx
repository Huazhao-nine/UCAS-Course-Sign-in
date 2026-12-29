export type StatusKind = "idle" | "loading" | "success" | "error" | "info";
export type ToastState = { kind: Exclude<StatusKind, "idle">; message: string };

type ToastNotificationProps = {
	toast: ToastState | null;
	onClose: () => void;
};

export function ToastNotification({ toast, onClose }: ToastNotificationProps) {
	if (!toast) {
		return null;
	}

	return (
		<div
			className={`toast-notification toast-notification--${toast.kind}`}
			role={toast.kind === "error" ? "alert" : "status"}
		>
			<p>{toast.message}</p>
			<button type="button" onClick={onClose} aria-label="关闭提示">
				×
			</button>
		</div>
	);
}

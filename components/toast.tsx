"use client";

type ToastProps = {
  message: string | null;
  tone?: "info" | "error" | "success";
  onClose?: () => void;
};

const toneClass = {
  info: "border-slate-300 bg-white text-ink",
  error: "border-red-200 bg-red-50 text-red-800",
  success: "border-green-200 bg-green-50 text-green-800"
};

export function Toast({ message, tone = "info", onClose }: ToastProps) {
  if (!message) {
    return null;
  }

  return (
    <div
      className={`fixed right-4 top-4 z-50 flex max-w-sm items-start gap-3 rounded border px-4 py-3 text-sm shadow-sm ${toneClass[tone]}`}
      role="alert"
    >
      <span className="flex-1">{message}</span>
      {onClose ? (
        <button className="font-semibold text-current" onClick={onClose} type="button">
          Close
        </button>
      ) : null}
    </div>
  );
}

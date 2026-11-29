import { useEffect } from "react";
import { Inbox, Mail, MessageCircle, MessageSquareText, PhoneIncoming, ShieldAlert, Siren, TriangleAlert, X } from "lucide-react";

const LIFETIME_MS = 8000;
// A problem the presenter has to act on (or a monitoring alarm) stays long enough to be read.
const NOTICE_LIFETIME_MS = 15000;
const LONG = new Set(["notice", "access", "alarm"]);
const ICONS = { whatsapp: MessageCircle, sms: MessageSquareText, notice: TriangleAlert, call: PhoneIncoming, inbox: Inbox, access: ShieldAlert, alarm: Siren };

function Toast({ toast, onDismiss, onOpen }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), LONG.has(toast.channel) ? NOTICE_LIFETIME_MS : LIFETIME_MS);
    return () => clearTimeout(timer);
  }, [toast.id, toast.channel, onDismiss]);
  const Icon = ICONS[toast.channel] ?? Mail;
  return (
    <li className={`toast toast-${toast.channel}`}>
      <button type="button" className="toast-body" onClick={() => onOpen(toast)}>
        <span className="toast-icon">
          <Icon size={16} aria-hidden="true" />
        </span>
        <span className="toast-text">
          <strong>{toast.title}</strong>
          <small>{toast.text}</small>
        </span>
      </button>
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => onDismiss(toast.id)}>
        <X size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Live notifications: WhatsApp messages in and out, emails as they are delivered, and problems the presenter should see. */
export default function Toasts({ toasts, onDismiss, onOpen }) {
  if (!toasts.length) return null;
  return (
    <ol className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} onOpen={onOpen} />
      ))}
    </ol>
  );
}

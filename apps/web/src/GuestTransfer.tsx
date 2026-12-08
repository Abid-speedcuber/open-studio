import {
  Check,
  Download,
  LoaderCircle,
  Share2,
  Upload,
  RefreshCw,
} from 'lucide-react';
import { IconButton } from './ui';
export function GuestTransfer({
  sent,
  total,
  recording,
  recoverable,
  pending,
  exporting,
  shareable,
  message,
  onDownload,
  onShare,
  onRetry,
}: {
  sent: number;
  total: number;
  recording: boolean;
  recoverable: boolean;
  pending: number;
  exporting: boolean;
  shareable: boolean;
  message?: string;
  onDownload: () => void;
  onShare: () => void;
  onRetry?: () => void;
}) {
  if (
    !recording &&
    !total &&
    !(recoverable && (pending > 0 || shareable)) &&
    !onRetry
  )
    return null;
  const saved = total > 0 && sent === total;
  const label = `Recording packages: ${sent} of ${total} saved on host`;
  return (
    <div
      className="guest-transfer"
      role="status"
      aria-live="off"
      data-recording={recording}
      data-upload-state={
        recoverable && pending ? 'recovery' : saved ? 'saved' : 'uploading'
      }
    >
      {(total > 0 || recording) && (
        <span
          className="guest-transfer-progress"
          title={message ? `${label}. ${message}` : label}
          tabIndex={0}
        >
          {saved && !recording ? <Check size={14} /> : <Upload size={14} />}
          <output className="guest-transfer-count" aria-label={label}>
            {sent}/{total}
          </output>
        </span>
      )}
      {onRetry && (
        <IconButton label="Retry my recording" onClick={onRetry}>
          <RefreshCw size={18} />
        </IconButton>
      )}
      {recoverable && pending > 0 && (
        <IconButton
          label="Download backup ZIP"
          disabled={exporting}
          onClick={onDownload}
        >
          {exporting ? (
            <LoaderCircle className="spin" size={18} />
          ) : (
            <Download size={18} />
          )}
        </IconButton>
      )}
      {recoverable && shareable && (
        <IconButton label="Share exported ZIP" onClick={onShare}>
          <Share2 size={18} />
        </IconButton>
      )}
    </div>
  );
}

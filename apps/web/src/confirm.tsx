import { useCallback, useEffect, useRef, useState } from 'react';
type Request = {
  title: string;
  message: string;
  accept: string;
  resolve: (answer: boolean) => void;
};
function Confirmation({
  request,
  finish,
}: {
  request: Request;
  finish: (answer: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="settings-dialog consent-dialog"
      aria-labelledby="action-title"
      onCancel={(event) => {
        event.preventDefault();
        finish(false);
      }}
    >
      <h2 id="action-title">{request.title}</h2>
      <p>{request.message}</p>
      <div className="consent-actions">
        <button autoFocus onClick={() => finish(false)}>
          Cancel
        </button>
        <button className="primary" onClick={() => finish(true)}>
          {request.accept}
        </button>
      </div>
    </dialog>
  );
}
export function useConfirmation() {
  const [request, setRequest] = useState<Request>();
  const pending = useRef<Request | undefined>(undefined);
  useEffect(
    () => () => {
      pending.current?.resolve(false);
    },
    [],
  );
  const ask = useCallback(
    (title: string, message: string, accept = 'Continue') => {
      pending.current?.resolve(false);
      return new Promise<boolean>((resolve) => {
        const request = { title, message, accept, resolve };
        pending.current = request;
        setRequest(request);
      });
    },
    [],
  );
  function finish(answer: boolean) {
    pending.current?.resolve(answer);
    pending.current = undefined;
    setRequest(undefined);
  }
  return {
    ask,
    confirmation: request ? (
      <Confirmation request={request} finish={finish} />
    ) : null,
  };
}

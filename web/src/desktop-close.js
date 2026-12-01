// Native owns close requests. No tauri://close-requested JS listener survives
// page navigation and leaves an orphaned automatic prevent_close behind.
export function closeRequestHandler({flush, invoke, onError}) {
  return async ({payload: requestId}) => {
    try {
      await flush();
      await invoke('close_application', {requestId});
    } catch (error) {
      onError(error);
      await invoke('close_failed', {requestId}).catch(() => {});
    }
  };
}

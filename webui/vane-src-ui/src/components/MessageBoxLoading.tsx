const MessageBoxLoading = () => {
  return (
    <div
      className="flex flex-col gap-3 w-full max-w-2xl py-4 animate-pulse"
      role="status"
      aria-label="Ожидание ответа"
    >
      <div className="h-3 rounded-full w-32 bg-vane-surface-container-high" />
      <div className="h-3.5 rounded-full w-full bg-vane-surface-container" />
      <div className="h-3.5 rounded-full w-10/12 bg-vane-surface-container" />
      <div className="h-3.5 rounded-full w-8/12 bg-vane-surface-container" />
    </div>
  );
};

export default MessageBoxLoading;

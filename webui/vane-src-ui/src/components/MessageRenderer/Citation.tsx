const Citation = ({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) => {
  const isSafe =
    typeof href === 'string' &&
    (/^(https?:\/\/|file_id:\/\/|\/)/i.test(href.trim()) || href.startsWith('#'));

  if (!isSafe) {
    return (
      <span className="inline-flex items-center font-mono text-[11px] leading-none bg-vane-surface-container text-vane-on-surface-muted px-1.5 py-0.5 rounded-md ml-1 align-middle">
        {children}
      </span>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center font-mono text-[11px] font-medium leading-none bg-vane-secondary-container text-vane-on-secondary-container hover:bg-vane-secondary hover:text-vane-on-secondary px-1.5 py-0.5 rounded-md ml-1 no-underline align-middle transition-colors duration-state-change"
    >
      {children}
    </a>
  );
};

export default Citation;

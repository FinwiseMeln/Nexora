const Layout = ({ children }: { children: React.ReactNode }) => {
  return (
    <main className="bg-vane-surface text-vane-on-surface min-h-[calc(100vh-4rem)] w-full overflow-x-clip">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 w-full min-w-0">
        {children}
      </div>
    </main>
  );
};

export default Layout;

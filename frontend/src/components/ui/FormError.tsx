/** Why a form could not be sent. */
export function FormError({ children }: { children: string }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-ui text-red-300">
      {children}
    </p>
  );
}

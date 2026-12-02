export default function Loading() {
  return (
    <div className="routeLoading" role="status" aria-live="polite" aria-busy="true">
      <span className="visually-hidden">Loading</span>
      <span aria-hidden>…</span>
    </div>
  );
}

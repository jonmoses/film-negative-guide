export function StatusBar({ left, right }: { left: string[]; right: string[] }) {
  return (
    <footer className="status">
      {left.map((t, i) => <span key={`l${i}`}>{t}</span>)}
      <span className="spacer" />
      {right.map((t, i) => <span key={`r${i}`}>{t}</span>)}
    </footer>
  );
}

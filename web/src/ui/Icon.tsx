export type IconName = "home" | "list" | "bowl" | "plus";

const PATHS: Record<IconName, React.ReactNode> = {
  home: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v8.5h8.5" />
    </>
  ),
  list: (
    <>
      <path d="M8 7h12M8 12h12M8 17h12" />
      <circle cx="4" cy="7" r=".6" />
      <circle cx="4" cy="12" r=".6" />
      <circle cx="4" cy="17" r=".6" />
    </>
  ),
  bowl: (
    <>
      <path d="M3.5 11.5h17a8.5 8.5 0 0 1-17 0z" />
      <path d="M8 20.5h8" />
      <path d="M9 8.5c0-1.2 1-1.5 1-2.7M13 8.5c0-1.2 1-1.5 1-2.7" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
};

/** Line icons, drawn at 24x24 and sized by CSS. Decorative: the label next to them names the control. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}

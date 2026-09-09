type HeaderProps = {
  connected: boolean;
  baseUrl: string;
};

function Header({ connected, baseUrl }: HeaderProps) {
  return (
    <header className="topbar">
      <div className="topbar__brand">
        <div className="topbar__brandMark" aria-hidden="true">
          T
        </div>
        <div className="topbar__titleBlock">
          <p className="eyebrow">TROLLEY CONTROL</p>
          <h1>DRIVER STATION</h1>
        </div>
      </div>

      <div className="topbar__meta">
        <div className="topbar__metaItem">
          <span className="topbar__metaLabel">TEAM</span>
          <strong>R技術部</strong>
        </div>
        <div className="topbar__metaItem">
          <span className="topbar__metaLabel">API TARGET</span>
          <code>{baseUrl}</code>
        </div>
        <div
          className={`statusBadge ${connected ? "statusBadge--online" : "statusBadge--offline"}`}
        >
          <span className="statusBadge__dot" aria-hidden="true" />
          <span className="statusBadge__label">
            {connected ? "ONLINE" : "OFFLINE"}
          </span>
        </div>
      </div>
    </header>
  );
}

export default Header;

import { tabPath, type HomeTab } from './routes.ts';

interface TabItem {
  id: HomeTab;
  label: string;
  renderIcon: (active: boolean) => preact.JSX.Element;
}

const TABS: TabItem[] = [
  {
    id: 'home',
    label: '首页',
    renderIcon: (active) => (
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <path
          d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"
          fill={active ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linejoin="round"
        />
      </svg>
    ),
  },
  {
    id: 'battle',
    label: '好友对战',
    renderIcon: (active) => (
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <circle cx="9.5" cy="12" r="5.5" fill={active ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" />
        <circle
          cx="15"
          cy="12"
          r="5.5"
          fill={active ? 'var(--paper)' : 'var(--card)'}
          stroke="currentColor"
          stroke-width="1.8"
        />
      </svg>
    ),
  },
  {
    id: 'practice',
    label: '练习',
    renderIcon: (active) => (
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <rect
          x="3.5"
          y="3.5"
          width="17"
          height="17"
          rx="2.5"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linejoin="round"
        />
        <path
          d="M3.5 9.5h17M3.5 14.5h17M9.5 3.5v17M14.5 3.5v17"
          stroke="currentColor"
          stroke-width={active ? '1.6' : '1.3'}
          opacity={active ? '0.45' : '0.6'}
        />
        <path
          d="M10.2 8.7l5.4 3.3-5.4 3.3z"
          fill={active ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
      </svg>
    ),
  },
  {
    id: 'learn',
    label: '学习',
    renderIcon: (active) => (
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
        <path d="M2.5 9.5L12 5l9.5 4.5L12 14z" fill={active ? 'currentColor' : 'none'} />
        <path d="M6.5 12v4.2c1.4 1.4 3.3 2.1 5.5 2.1s4.1-.7 5.5-2.1V12M21.5 9.5v5" fill="none" />
      </svg>
    ),
  },
  {
    id: 'me',
    label: '我的',
    renderIcon: (active) => (
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <circle
          cx="12"
          cy="8.2"
          r="3.8"
          fill={active ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="1.8"
        />
        <path
          d="M4.8 19.6c0-3.4 3.2-5.8 7.2-5.8s7.2 2.4 7.2 5.8"
          fill={active ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    ),
  },
];

/** dot：「我的」图标上亮红点；learn：后台开了学习 */
export function TabBar({ active, onSelect, dot, learn }: { active: HomeTab; onSelect: (tab: HomeTab) => void; dot: boolean; learn: boolean }) {
  return (
    <nav class="home-tabbar" aria-label="主导航">
      {TABS.filter((t) => learn || t.id !== 'learn').map((t) => {
        const isActive = active === t.id;
        return (
          <a
            key={t.id}
            href={tabPath(t.id)}
            class={`home-tab-item${isActive ? ' on' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              if (!isActive) onSelect(t.id);
            }}
          >
            <span class="home-tab-icon">
              {t.renderIcon(isActive)}
              {dot && t.id === 'me' ? <i class="red-dot" role="img" aria-label="有新动静" /> : null}
            </span>
            <span class="home-tab-label">{t.label}</span>
          </a>
        );
      })}
    </nav>
  );
}

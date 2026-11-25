import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  size?: 'md' | 'sm' | 'icon';
};

export function Button({ variant = 'default', size = 'md', className = '', type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={`ui-btn ${className}`} data-variant={variant} data-size={size} {...rest} />;
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'info' | 'brand';

export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className="ui-badge" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

export function Panel({ title, description, actions, tone, children, className = '' }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; tone?: 'info' | 'warn'; children?: ReactNode; className?: string }) {
  return (
    <section className={`ui-panel ${className}`} data-tone={tone}>
      {(title || actions) && (
        <div className="ui-panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="ui-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="ui-empty" role="status">
      {icon}
      <strong>{title}</strong>
      {children && <small>{children}</small>}
    </div>
  );
}

export function Banner({ tone, children, role }: { tone?: 'danger' | 'info'; children: ReactNode; role?: 'alert' | 'status' }) {
  return (
    <p className="ui-banner" data-tone={tone} role={role}>
      {children}
    </p>
  );
}

export function Code({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <pre className="ui-code" tabIndex={0} aria-label={label}>
      {children}
    </pre>
  );
}

export function DefinitionList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="ui-dl">
      {items.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

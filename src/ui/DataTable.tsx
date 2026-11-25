import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Button } from './primitives';
import { EmptyState } from './primitives';

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Provide a sort value to make the column sortable. */
  sort?: (row: T) => string | number;
  hidden?: boolean;
};

type Props<T> = {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  /** Text used by the search box. Omit to hide the box. */
  searchText?: (row: T) => string;
  searchLabel?: string;
  pageSize?: number;
  empty?: { title: string; hint?: string };
  caption: string;
  tools?: ReactNode;
};

/** Accessible table with optional search, sortable columns and pagination. */
export function DataTable<T>({ rows, columns, rowKey, searchText, searchLabel = 'Search', pageSize = 10, empty, caption, tools }: Props<T>) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const visible = columns.filter((c) => !c.hidden);

  const processed = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = q && searchText ? rows.filter((r) => searchText(r).toLowerCase().includes(q)) : rows;
    const col = sort && columns.find((c) => c.key === sort.key);
    if (sort && col?.sort) {
      const get = col.sort;
      out = [...out].sort((a, b) => (get(a) > get(b) ? 1 : get(a) < get(b) ? -1 : 0) * sort.dir);
    }
    return out;
  }, [rows, query, sort, columns, searchText]);

  const pages = Math.max(1, Math.ceil(processed.length / pageSize));
  const current = Math.min(page, pages - 1);
  const slice = processed.slice(current * pageSize, current * pageSize + pageSize);

  return (
    <div>
      {(searchText || tools) && (
        <div className="ui-table-tools">
          {searchText && (
            <label className="row" style={{ gap: 8 }}>
              <Search size={16} aria-hidden />
              <span className="sr-only">{searchLabel}</span>
              <input className="ui-input" type="search" placeholder={searchLabel} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
            </label>
          )}
          {tools}
        </div>
      )}
      <div className="ui-table-wrap">
        <table className="ui-table">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {visible.map((c) => (
                <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  {c.sort ? (
                    <button onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: (s.dir * -1) as 1 | -1 } : { key: c.key, dir: 1 }))}>
                      {c.header}
                      {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((r) => (
              <tr key={rowKey(r)}>
                {visible.map((c) => (
                  <td key={c.key}>{c.render(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!slice.length && <EmptyState title={empty?.title ?? 'Nothing to show'}>{empty?.hint}</EmptyState>}
      </div>
      {pages > 1 && (
        <div className="ui-pager">
          <span>
            Page {current + 1} of {pages} · {processed.length} rows
          </span>
          <Button size="sm" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Previous
          </Button>
          <Button size="sm" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

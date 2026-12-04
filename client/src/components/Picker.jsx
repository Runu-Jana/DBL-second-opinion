import { useEffect, useId, useRef, useState } from 'react';

// A styled stand-in for <select>: the browser's own option list is a plain grey box that does not
// match the forms. Rounded panel, optional search, a tick on the chosen item, full keyboard use
// (arrows, Home/End, Enter, Esc, typing to search). onChange gets { target: { value } } like a select.
export default function Picker({ id, value, onChange, options, placeholder = 'Choose', invalid, searchable }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const wrap = useRef(null);
  const btn = useRef(null);
  const search = useRef(null);
  const list = useRef(null);
  const pop = useRef(null);
  const listId = useId();

  const all = value && !options.includes(value) ? [...options, value] : options;
  const shown = q.trim() ? all.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase())) : all;

  const show = () => {
    setQ(''); setActive(Math.max(0, all.indexOf(value))); setOpen(true);
  };
  const close = (focus = true) => { setOpen(false); if (focus && btn.current) btn.current.focus(); };
  const pick = (o) => { onChange({ target: { value: o } }); close(); };

  useEffect(() => {
    if (!open) return undefined;
    if (searchable && search.current) search.current.focus({ preventScroll: true });
    // Always opens downwards (upwards would slide under the sticky header); scroll the page just
    // enough that the whole list is on screen.
    const r = pop.current && pop.current.getBoundingClientRect();
    if (r && r.bottom > window.innerHeight - 12) window.scrollBy({ top: r.bottom - window.innerHeight + 16, behavior: 'smooth' });
    const away = (e) => { if (wrap.current && !wrap.current.contains(e.target)) close(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // keep the highlighted option in view
    const ul = list.current;
    const el = ul && ul.querySelector(`[data-i="${active}"]`);
    if (!el) return;   // scroll only the list, never the page (scrollIntoView would move the window too)
    if (el.offsetTop < ul.scrollTop) ul.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = el.offsetTop + el.offsetHeight - ul.clientHeight;
  }, [active, open, q]);

  const keys = (e) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); }
      return;
    }
    const last = shown.length - 1;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(last, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(last); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) pick(shown[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close(false);
  };

  return (
    <div className={'pj-picker' + (open ? ' open' : '')} ref={wrap} onKeyDown={keys}>
      <button ref={btn} id={id} type="button" className={'pj-select pj-picker-btn' + (invalid ? ' err' : '') + (value ? '' : ' empty')}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} onClick={() => (open ? close() : show())}>
        <span>{value || placeholder}</span>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="pj-picker-pop" ref={pop}>
          {searchable && (
            <input ref={search} className="pj-picker-search" placeholder="Type to search" value={q} aria-label="Search"
              onChange={(e) => { setQ(e.target.value); setActive(0); }} />
          )}
          <ul ref={list} id={listId} role="listbox" aria-labelledby={id}>
            {shown.length ? shown.map((o, i) => (
              <li key={o} data-i={i} role="option" aria-selected={o === value}
                className={(i === active ? 'active' : '') + (o === value ? ' chosen' : '')}
                onPointerEnter={() => setActive(i)} onClick={() => pick(o)}>
                <span>{o}</span>
                {o === value && <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
              </li>
            )) : <li className="none">No match. Try “Other / not sure”.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

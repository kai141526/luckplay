import { useEffect } from 'react';

const ACTION_HEADER_PATTERN = /^(操作|切换查看|快捷操作|审核操作|处理操作|actions?|manage)$/i;

function isActionHeader(th: HTMLTableCellElement): boolean {
  const txt = (th.textContent ?? '').replace(/[?\u200B-\u200D\uFEFF]/g, '').trim();
  return ACTION_HEADER_PATTERN.test(txt);
}

function enhanceTable(table: HTMLTableElement) {
  const thead = table.tHead;
  if (!thead || thead.rows.length === 0) return;
  const headerRow = thead.rows[thead.rows.length - 1];
  const ths = Array.from(headerRow.cells).filter((c): c is HTMLTableCellElement => c.tagName === 'TH');
  if (ths.length < 2) return;

  const lastTh = ths[ths.length - 1];
  const hasActionCol = isActionHeader(lastTh);

  // 1. Mark sticky right action column on header & every body row
  if (hasActionCol) {
    table.classList.add('luka-table-has-sticky-action');
    lastTh.classList.add('luka-sticky-action-th');
    for (const tbody of Array.from(table.tBodies)) {
      for (const row of Array.from(tbody.rows)) {
        if (row.cells.length === 0) continue;
        // Skip empty-state colspan rows
        const onlyCell = row.cells[0];
        if (row.cells.length === 1 && onlyCell.colSpan > 1) {
          onlyCell.classList.remove('luka-sticky-action-td');
          continue;
        }
        const lastTd = row.cells[row.cells.length - 1];
        if (lastTd && lastTd.colSpan === 1) {
          lastTd.classList.add('luka-sticky-action-td');
        }
      }
    }
  }

  // 2. Attach column width drag handles to every header cell
  ths.forEach((th, idx) => {
    // Skip checkbox-only first column
    if (idx === 0 && th.querySelector('input[type="checkbox"]') && !(th.textContent ?? '').trim()) {
      return;
    }
    if (!th.classList.contains('luka-resizable-th')) {
      th.classList.add('luka-resizable-th');
    }
    if (th.querySelector(':scope > .luka-col-resizer')) return;
    const handle = document.createElement('span');
    handle.className = 'luka-col-resizer';
    handle.title = '按住左右拖动调整列宽';
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('mousedown', (downEvent) => {
      downEvent.preventDefault();
      downEvent.stopPropagation();

      // Snapshot current pixel widths on all headers before switching to explicit widths
      const allThs = Array.from(headerRow.cells).filter(
        (c): c is HTMLTableCellElement => c.tagName === 'TH',
      );
      if (!table.dataset.colWidthsLocked) {
        const snapshotWidths = allThs.map((cell) => Math.max(52, Math.round(cell.getBoundingClientRect().width)));
        allThs.forEach((cell, i) => {
          cell.style.width = `${snapshotWidths[i]}px`;
          cell.style.minWidth = `${snapshotWidths[i]}px`;
        });
        table.style.tableLayout = 'fixed';
        table.style.width = `${snapshotWidths.reduce((a, b) => a + b, 0)}px`;
        table.dataset.colWidthsLocked = '1';
      }

      const startX = downEvent.clientX;
      const startColW = Math.max(52, Math.round(th.getBoundingClientRect().width));
      const startTableW = Math.round(table.getBoundingClientRect().width);
      handle.classList.add('is-dragging');
      document.body.classList.add('luka-col-resizing');

      const onMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextColW = Math.max(60, Math.min(720, startColW + delta));
        const appliedDelta = nextColW - startColW;
        th.style.width = `${nextColW}px`;
        th.style.minWidth = `${nextColW}px`;
        table.style.width = `${Math.max(startTableW + appliedDelta, nextColW)}px`;
      };

      const onUp = () => {
        handle.classList.remove('is-dragging');
        document.body.classList.remove('luka-col-resizing');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    th.appendChild(handle);
  });
}

function scanAllTables() {
  const tables = document.querySelectorAll<HTMLTableElement>('table.luka-table, table.l-table');
  tables.forEach((t) => enhanceTable(t));
}

/**
 * Global enhancer mounted once inside AdminShell:
 * 1. Makes every `.luka-table` / `.l-table` column header draggable to resize widths.
 * 2. Pins the rightmost Action column (`操作` / `切换查看` / `Actions`) sticky to the right edge.
 * 3. Automatically watches dynamic page switches, modals, and async table row loads.
 */
export function AdminTableEnhancer() {
  useEffect(() => {
    let rafId: number | null = null;
    const scheduleScan = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        scanAllTables();
      });
    };

    scheduleScan();

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
          scheduleScan();
          return;
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return null;
}

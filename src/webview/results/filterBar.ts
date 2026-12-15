/**
 * WHERE / ORDER BY boxes of a table tab: completion of column names and keywords while typing
 * (Ctrl+Space forces it), and the ORDER BY filled by a click on a column header.
 */
import { accept, FilterField, sortOf, Suggestion, Suggestions, suggest, toggleSort } from '../../database/filterLogic';
import type { FromResultsWebview, ResultTab } from '../../database/resultsProtocol';
import { t } from '../../i18n/i18n';
import { h } from './dom';
import { keepFocus, place } from './popup';

type Post = (message: FromResultsWebview) => void;

/** The boxes of the table tab on screen (rebuilt with each render). */
let boxes: { where: HTMLInputElement; orderBy: HTMLInputElement; apply: (page: number) => void } | undefined;
let popup: HTMLElement | undefined;

function closePopup(): void {
  popup?.remove();
  popup = undefined;
}

/** Text the user sees in the ORDER BY box, including what they typed and did not apply yet. */
export function currentOrderBy(tab: ResultTab): string {
  return boxes?.orderBy.value ?? tab.table?.orderBy ?? '';
}

/** A click on a column header: fills ORDER BY (Shift adds to the others) and reloads the first page. */
export function sortByColumn(column: string, additive: boolean): void {
  if (!boxes) {
    return;
  }
  boxes.orderBy.value = toggleSort(boxes.orderBy.value, column, additive);
  boxes.apply(0);
}

export { sortOf };

function attachCompletion(input: HTMLInputElement, field: FilterField, columns: () => string[], apply: () => void): void {
  let shown: { suggestions: Suggestions; index: number } | undefined;
  const choose = (item: Suggestion) => {
    if (!shown) {
      return;
    }
    const result = accept(input.value, input.selectionStart ?? input.value.length, shown.suggestions, item);
    input.value = result.text;
    input.setSelectionRange(result.caret, result.caret);
    close();
    refresh(false);
  };
  const close = () => {
    shown = undefined;
    closePopup();
  };
  const draw = () => {
    closePopup();
    if (!shown) {
      return;
    }
    const current = shown;
    const list = h(
      'div',
      { className: 'popup completion', role: 'listbox' },
      ...current.suggestions.items.slice(0, 50).map((item, i) =>
        h(
          'div',
          { className: `option${i === current.index ? ' active' : ''}`, role: 'option', onMousedown: () => choose(item) },
          h('span', { className: `kind ${item.kind}` }, item.kind === 'column' ? 'c' : 'k'),
          item.label,
        ),
      ),
    );
    keepFocus(list);
    popup = list;
    place(list, input);
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };
  const refresh = (force: boolean) => {
    const found = suggest(field, input.value, input.selectionStart ?? input.value.length, columns(), force);
    shown = found && { suggestions: found, index: 0 };
    draw();
  };
  input.addEventListener('input', () => refresh(false));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === ' ') {
      e.preventDefault();
      refresh(true);
      return;
    }
    if (shown) {
      const count = Math.min(shown.suggestions.items.length, 50);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        shown.index = (shown.index + (e.key === 'ArrowDown' ? 1 : -1) + count) % count;
        draw();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        choose(shown.suggestions.items[shown.index]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
    }
    if (e.key === 'Enter') {
      apply();
    }
  });
}

/** WHERE and ORDER BY boxes, page arrows. */
export function renderTableFilters(tab: ResultTab, post: Post, pendingCount: (tab: ResultTab) => number, tool: (icon: string, title: string, onClick: () => void, disabled?: boolean) => HTMLElement): HTMLElement {
  closePopup();
  const table = tab.table!;
  const where = h('input', { type: 'text', className: 'filter', value: table.where, placeholder: 'WHERE', spellcheck: 'false', autocomplete: 'off' });
  const orderBy = h('input', { type: 'text', className: 'filter', value: table.orderBy, placeholder: 'ORDER BY', spellcheck: 'false', autocomplete: 'off' });
  const apply = (page: number) => {
    closePopup();
    post({ type: 'table', id: tab.id, where: where.value, orderBy: orderBy.value, page, pending: pendingCount(tab) });
  };
  boxes = { where, orderBy, apply };
  const columns = () => (tab.edit ? tab.edit.columns.map((c) => c.name) : tab.columns);
  attachCompletion(where, 'where', columns, () => apply(0));
  attachCompletion(orderBy, 'orderBy', columns, () => apply(0));
  return h(
    'div',
    { className: 'filters' },
    where,
    orderBy,
    tool('arrow-left', t('Previous Page'), () => apply(table.page - 1), table.page === 0),
    h('span', { className: 'muted' }, t('Page {0}', table.page + 1)),
    tool('arrow-right', t('Next Page'), () => apply(table.page + 1), !tab.truncated),
  );
}

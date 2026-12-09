import { isProjectSample, isSampleId } from './audio/samples';
import { type LibraryItem, search } from './library';

export interface BrowserOptions {
  items(): LibraryItem[];
  onPreview(item: LibraryItem): void;
  /** Load the item onto the target track. */
  onChoose(item: LibraryItem): void;
  /** Delete an imported sample. */
  onDelete(item: LibraryItem): Promise<void>;
  /** Show a short message. */
  onNotice(message: string): void;
  onClose(): void;
}

export interface SoundBrowser {
  readonly isOpen: boolean;
  /** Opens with the cursor on `current` (the track's sound). */
  open(target: string, current: string): void;
  close(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/**
 * Searchable sound picker. Typing filters, ↑/↓ moves and previews,
 * Enter loads onto the track (Shift+Enter loads and stays open), Esc closes.
 * Music keeps playing the whole time.
 */
export function createBrowser(root: HTMLElement, opts: BrowserOptions): SoundBrowser {
  const overlay = el('div', 'browser');
  const panel = el('div', 'browser-panel');
  const title = el('div', 'browser-title');
  const input = el('input', 'browser-search');
  input.placeholder = 'Search sounds… (try "laser", "bass", "sci-fi")';
  input.spellcheck = false;
  const list = el('ul', 'browser-list');
  const foot = el('div', 'browser-foot');
  foot.innerHTML =
    '<kbd>↑↓</kbd> preview · <kbd>Enter</kbd> load · <kbd>Shift+Enter</kbd> load &amp; keep browsing · ' +
    '<kbd>Shift+Del</kbd> delete imported sample · <kbd>Esc</kbd> close';
  panel.append(title, input, list, foot);
  overlay.append(panel);
  root.append(overlay);

  let results: LibraryItem[] = [];
  let index = 0;
  let isOpen = false;

  function renderList(): void {
    list.replaceChildren(
      ...results.map((item, i) => {
        const li = el('li', i === index ? 'active' : '');
        li.append(el('span', 'item-name', item.name));
        if (item.folder !== undefined) li.append(el('span', 'item-meta', `samples/${item.folder ? `${item.folder}/` : ''}`));
        if (item.duration !== undefined) li.append(el('span', 'item-meta', `${item.duration.toFixed(1)}s`));
        li.append(el('span', `item-cat cat-${item.category.toLowerCase()}`, item.category));
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          index = i;
          opts.onChoose(item);
          close();
        });
        return li;
      }),
    );
    if (results.length === 0) list.append(el('li', 'empty', 'No sounds match.'));
    list.children[index]?.scrollIntoView({ block: 'nearest' });
  }

  function refilter(): void {
    results = search(opts.items(), input.value);
    index = 0;
    renderList();
  }

  function move(delta: number): void {
    if (results.length === 0) return;
    index = (index + delta + results.length) % results.length;
    renderList();
    opts.onPreview(results[index]);
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    overlay.classList.remove('open');
    input.blur();
    opts.onClose();
  }

  input.addEventListener('input', refilter);
  input.addEventListener('blur', () => isOpen && input.focus()); // keep typing going to the search box
  input.addEventListener('keydown', (e) => {
    const item = results[index];
    switch (e.key) {
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(-1);
        break;
      case 'Enter':
        if (item) {
          opts.onChoose(item);
          if (!e.shiftKey) close();
        }
        break;
      case 'Escape':
        close();
        break;
      case 'Delete':
        if (!e.shiftKey || !item || !isSampleId(item.id)) return;
        if (isProjectSample(item.id)) {
          opts.onNotice(`"${item.name}" is in the samples/ folder: delete the file there to remove it`);
          break;
        }
        void opts.onDelete(item).then(() => {
          const keep = index;
          refilter();
          index = Math.min(keep, Math.max(0, results.length - 1));
          renderList();
        });
        break;
      case 'Tab':
        break; // stay in the search box
      default:
        return; // typing
    }
    e.preventDefault();
    e.stopPropagation();
  });
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) {
      e.preventDefault();
      close();
    }
  });

  return {
    get isOpen() {
      return isOpen;
    },
    open(target, current) {
      isOpen = true;
      title.innerHTML = '';
      title.append('Load sound into ', el('b', '', target));
      input.value = '';
      results = opts.items();
      index = Math.max(0, results.findIndex((r) => r.id === current));
      overlay.classList.add('open');
      renderList();
      input.focus();
    },
    close,
  };
}

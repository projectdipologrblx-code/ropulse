import { communitySections } from '../core/view.js';
import { createFeed, createList, el, set } from './shared.js';

export async function mount(root, context) {
  const abort = new AbortController(), { signal } = abort;
  root.innerHTML = `<div class="panel-head"><div><h2>Community Pulse</h2><p>Signals within the chart Roblox returned, not all of Roblox.</p></div></div><p id="pulse-status" class="feed-status" role="status"></p><div id="pulse-grid" class="grid gap-3 lg:grid-cols-3"></div>`;
  const $ = selector => root.querySelector(selector);
  let feed;
  const columns = communitySections([]).map(({ key, title }) => {
    const box = el('section', 'panel-card min-w-0 p-4'), rule = el('p', 'text-xs text-slate-500'), ol = el('ol', 'entries');
    box.append(el('h3', 'font-semibold', title), rule, ol);
    $('#pulse-grid').append(box);
    const list = createList(ol, {
      signal, retry: () => feed.refresh({ force: true }),
      create({ box: identity }) {
        const node = el('li', 'border-t border-rp-border py-3'), value = el('p', 'tabular text-sm text-rp-green');
        node.append(identity, value);
        return { node, value };
      },
      update(row, { game, text }) { set(row.value, text); }
    });
    return { key, rule, list };
  });
  feed = createFeed({
    prefs: context.prefs, status: $('#pulse-status'),
    onClear(state, message) { for (const c of columns) c.list.message(state === 'loading' ? 'Loading community signals…' : message, state === 'error'); },
    onData({ experiences }) {
      communitySections(experiences).forEach((section, i) => {
        const { list, rule } = columns[i];
        set(rule, section.rule);
        list.sync(section.games);
        list.render(section.games.map(game => ({ game, text: section.metric(game) })), 'No experiences qualify right now.');
      });
    }
  });
  let failed = false;
  await feed.refresh().catch(() => { failed = true; });
  return { refresh: feed.refresh, failed, unmount() { feed.stop(); abort.abort(); for (const c of columns) c.list.destroy(); root.replaceChildren(); } };
}

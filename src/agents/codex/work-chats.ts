import { createHash } from 'node:crypto';
import { clean } from '../../domain/labels';
import { parse } from '../../schemas';
import type { DesktopChat, WorkVisits } from '../shared/desktop-chats';

// One SQLite snapshot. Project only the route, binding and Work marker. The
// read-state list contains execution IDs, not ChatGPT conversation links.
// After pending clears, resolve only the visible chat's own saved version.
// Require one version, one slug and one explicitly marked Work model in the
// same user's account. A pending selection always overrides the saved one.
export const WORK_QUERY = `with current_view as (
  select scope, json_extract(value,'$.route') as route
  from settings where key='desktop-last-route-v1' and length(value)<=8192
    and (select count(*) from settings where key='desktop-last-route-v1')=1
), links as (
  select s.scope, b.key as binding, b.value as chat
  from settings s, json_each(s.value) b
  where s.key='client-thread-bindings-v1' and length(s.value)<=1048576
    and b.key glob 'local-chatgpt:*' and b.type='text' limit 501
), models as (
  select s.scope, json_extract(m.key,'$[2]') as chat, json_extract(m.key,'$[1]') as account,
    json_extract(m.key,'$[0]') as user, json_extract(m.value,'$.versionId') as version,
    json_type(m.value,'$.pending') as pending, json_extract(m.value,'$.pending.slug') as model
  from settings s, json_each(s.value) m
  where s.key='chatgpt-conversation-model-picker-versions-v1'
    and length(s.value)<=1048576 and json_array_length(m.key)=3
    and json_extract(m.value,'$.selectionMode')='model' limit 501
)
select v.scope, v.route, l.binding, l.chat,
  case when m.pending is null and substr(v.route,-36)=l.chat
    and length(m.version) between 1 and 128 and instr(m.user,'/')=0 and instr(m.account,'/')=0
  then (
    select json_extract(ver.value,'$.slugs[0]')
    from settings s, json_each(s.value,'$.response.versions') ver
    where s.scope=v.scope and s.key='chatgpt-work-models-v1/'||m.user||'/'||m.account
      and length(s.value)<=1048576 and json_extract(ver.value,'$.id')=m.version
    group by s.scope having count(*)=1 and json_array_length(ver.value,'$.slugs')=1
      and json_extract(ver.value,'$.slugs[0]') glob '*-wm'
      and (select count(*)=1 and json_type(item.value,'$.is_work_mode_model')='true'
           from json_each(s.value,'$.response.models') item
           where json_extract(item.value,'$.slug')=json_extract(ver.value,'$.slugs[0]'))
  ) else m.model end as model,
  (select json_extract(p.value,'$.name')
    from settings s, json_each(s.value) a, json_each(a.value,'$.projects') p
    where s.scope=v.scope and s.key='chatgpt-sidebar-state-v2'
      and length(s.value)<=1048576 and a.key=m.account
      and v.route glob '/g/g-p-*/c/*' and substr(v.route,-36)=l.chat
      and json_extract(p.value,'$.id')=substr(v.route,4,36)
    limit 1) as project
from current_view v join links l on l.scope=v.scope
join models m on m.scope=v.scope and m.chat=l.chat limit 501`;

// Only these two shapes are handled by the desktop app's HTTPS conversation
// handler. Never reuse a supplied origin, query, fragment, escape or share URL.
const routePattern =
  /^\/(?:g\/[A-Za-z0-9_-]{1,256}\/)?c\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
export function workLink(route: string): string {
  if (!routePattern.test(route)) throw Error('Chat changed');
  return 'https://chatgpt.com' + route;
}

/** Only remember conversations actually seen on this launch, never the
 * entire model history. A pending model can clear after the turn ends. */
export function visitedWork(output: string, { previous, now }: WorkVisits) {
  const records = parse('desktopWorkRoutes', output);
  const route = records[0]?.route;
  const current = route && routePattern.exec(route)?.[1];
  const chats: DesktopChat[] = [];
  let shown: string | undefined;
  const prior = new Map(
    previous?.chats
      .filter((c) => c.workRoute)
      .map((c) => [c.workRoute!.slice(-36), c]),
  );
  const seen = new Set<string>();
  for (const { scope, binding, chat, model, project } of records) {
    if (seen.has(chat) || seen.has(binding)) throw Error('Ambiguous Work chat');
    seen.add(chat);
    seen.add(binding);
    const visit = prior.get(chat);
    const path = current === chat ? route : visit?.workRoute;
    if (!path || (model !== null && !model.endsWith('-wm'))) continue;
    const id =
      'work:' +
      createHash('sha256')
        .update(JSON.stringify([scope, binding, path]))
        .digest('hex');
    const old = visit?.id === id ? visit : undefined;
    if (!old && !model) continue;
    if (chat === current) shown = id;
    const activeAt = chat === current ? now : old?.activeAt;
    if (activeAt === undefined || now - activeAt >= 86400000) continue;
    const folder =
      clean(project).trim().slice(0, 64) || old?.folder || 'ChatGPT';
    chats.push({ id, workRoute: path, activeAt, label: 'Work', folder });
  }
  return { chats, shown, route };
}

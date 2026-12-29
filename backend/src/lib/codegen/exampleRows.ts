import {
  allowedValues, isOptional, MADE_AT, ownership, peopleTable, PICTURE, publicCondition, scoreColumn, shopOf, singular, targetOf, words,
  type AppColumn, type AppPlan, type AppTable,
} from './appPlan';
import { authorsOf } from './authors';
import { SAID } from './belongings';
import { ME, readExamples } from './examples';
import { CAPTIONS, IS_PEOPLE, MESSAGES, PEOPLE, PLACES, REVIEWS, SETTINGS, SIGNS, STATES, thingsFor, type Person, type Thing } from './exampleWords';
import { isLong, isStars, isWebAddress, labelOf, namingColumns, nounsOf, sentence } from './pages/parts';

/**
 * Example rows for the preview, made from what a blueprint says about its data. An app is ready to
 * look at with them before any AI has worked on it, and the same blueprint always gets the same
 * rows. When the AI writes an app, it sends better ones (examples.ts).
 */

type Row = Record<string, unknown> & { id: string };

/** What a row is about, and when. Rows that belong to it follow from this. */
interface Story {
  table: AppTable;
  index: number;
  /** Its place among the rows of the same parent, from 1. */
  place: number;
  thing?: Thing;
  /** Everything that the rows of its table are about. */
  things: Thing[];
  person?: Person;
  /** How many hours ago it was made or done. */
  age: number;
  /** When it takes place: days from today, and minutes since midnight. */
  start?: { day: number; minute: number };
  /** Whether it is behind us, for rows that take place at some time or can be ticked off. */
  isOver: boolean;
  /** The rows that it points to, by table. */
  near: Map<AppTable, Row>;
}

const PEOPLE_SHOWN = 5;
const MOST = 12;
/** Parts such as the steps of a recipe can be a few more. */
const MOST_PARTS = 24;

/** "gear_items" is "gear_item". */
const plainName = (name: string) => words(name).join('_');
const nameOf = (table: AppTable) => words(table.name).map(singular).join('_').replace(/(?<=.)_(item|entry|record|list|info)$/, '');
const cycle = <Item>(list: readonly Item[], index: number): Item => list[((index % list.length) + list.length) % list.length];
/** A number between two others that looks accidental but is always the same. */
function between(low: number, high: number, step: number, index: number, name: string): number {
  let mix = [...name].reduce((sum, letter) => Math.imul(sum, 31) + letter.charCodeAt(0), 7) ^ Math.imul(index + 1, 0x9e3779b1);
  mix = Math.imul(mix ^ (mix >>> 15), 0x85ebca6b);
  const steps = Math.floor((high - low) / step) + 1;
  return Number((low + (((mix ^ (mix >>> 13)) >>> 0) % steps) * step).toFixed(2));
}
const slug = (text: string) => text.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ─── Which rows ────────────────────────────────────────────

/** Tables after the ones that they point to. */
function inOrder(tables: AppTable[]): AppTable[] {
  const done: AppTable[] = [];
  const visit = (table: AppTable, on: AppTable[]) => {
    if (done.includes(table) || on.includes(table)) return;
    referencesOf(table, tables).forEach(({ target }) => visit(target, [...on, table]));
    done.push(table);
  };
  tables.forEach((table) => visit(table, []));
  return done;
}

const referencesOf = (table: AppTable, tables: AppTable[]) => table.columns.flatMap((column) => {
  const target = column.name === 'id' ? undefined : targetOf(column, tables);
  return target && target !== table ? [{ column, target }] : [];
});

/** There is one of these for each row that they belong to. */
const ONE_EACH = /(budget|reminder|payment|invoice|analytics?|stats?|statistic|setting|preference|detail|profile|summary|address|shipment|delivery|receipt|progress|location)$/;
/** Nobody does this twice for the same thing. */
const ONCE = /(favou?rite|like|follow|follower|enroll?ment|membership|member|bookmark|wishlist|cart|vote|rsvp|attendance|registration|participant|save|wish|streak)$/;
/** How many parts a row has. The first ones are looked at most. */
const SHARES = [5, 4, 3, 2, 2, 2, 2, 2];
const ONLY_ONE = /(setting|preference|config|configuration|option)$/;

/** Dates that lie ahead for most rows, by the name of the column or of its table. */
const AHEAD = /expect|estimat|due|deadline|schedul|start|begin|depart|check_?in|next|remind|planned|target|expir|valid|until|renew|upcoming|event/;
const AHEAD_TABLE = /(appointment|booking|reservation|event|meeting|class|session|trip|shift|reminder|task|todo|project|goal|sprint|milestone|exam|course|campaign|flight|match|tournament|concert|workshop|webinar|meetup|conference|show|screening|tour|visit)$/;
const BEHIND = /happen|occurr|taken|measured|reported|started|complet|finish|submit|paid|payment|sent|click|visited|watched|bought|purchas|order|joined|publish|clos|resolv|deliver|last|logged|record|birth|founded|hired|read_?(at|on)|done|answered|cancel/;
const isBehind = (name: string) => MADE_AT.test(name) || (BEHIND.test(name) && !/expect|estimat|due|planned|target|next|schedul/.test(name));
const END = /(^|_)(end|ends|finish|check_?out|return|arrival|to)(_|$)|(_|^)until/;
const DONE = /^(done|complete|completed|finished|closed|resolved|delivered|received|attended|archived|past|expired|paid|sent)$/i;
const FAILED = /cancel|reject|declin|fail|lost|refund|no_?show|abandon/i;
/** Dates that a row only has once it is finished. */
const FINISHED = /complet|finish|paid|clos|resolv|deliver|answered|read_?(at|on)|cancel|archiv|delet|return|redeem|left/;

const isMoment = (column: AppColumn) => column.date === 'day' || column.date === 'moment';

/** The column that says when a row takes place, if most of its rows lie ahead. */
const startColumn = (table: AppTable, isLog: boolean): AppColumn | undefined => {
  const dates = table.columns.filter((column) => isMoment(column) && !isBehind(plainName(column.name)) && !END.test(plainName(column.name)));
  return dates.find(({ name }) => AHEAD.test(plainName(name))) ?? (AHEAD_TABLE.test(nameOf(table)) && !isLog ? dates[0] : undefined);
};

/** Days from today, for rows that take place some time. The second half of them mostly comes later. */
const DAYS = [1, 2, -3, 3, 6, -9, 9, 14, -16, 20, 27, -30];
const MINUTES = [600, 870, 555, 990, 660, 1080, 780];
/** Hours since a row was made, the newest first. */
const AGES = [3, 27, 52, 98, 171, 268, 390, 540, 720, 960, 1240, 1600];

// ─── Values ────────────────────────────────────────────────

const day = (days: number) => `today${days < 0 ? days : `+${days}`}`;
const clock = (minute: number) => [Math.floor(minute / 60) % 24, minute % 60].map((part) => String(part).padStart(2, '0')).join(':');
const at = (column: AppColumn, days: number, minute: number) => (column.date === 'day' ? day(days) : `${day(days)}T${clock(minute)}`);
const ago = (column: AppColumn, hours: number) => (column.date === 'day' ? day(-Math.round(hours / 24)) : `now-${Math.max(1, Math.round(hours))}h`);

function dateValue(column: AppColumn, story: Story): string {
  const name = plainName(column.name);
  const { start, index, age } = story;
  if (column.date === 'time') return clock(/clos|end|to$/.test(name) ? 1080 : (start?.minute ?? cycle(MINUTES, index)));
  if (/^month|_month$/.test(name)) return ago(column, 0);
  if (/birth/.test(name)) return cycle(['1991-04-12', '1984-11-03', '1998-07-26', '1976-02-19', '2001-09-08'], index);
  if (/^(updated|modified)/.test(name)) return ago(column, age / 2);
  if (isBehind(name)) return ago(column, age);
  if (/expir|valid|renew|next/.test(name)) return at(column, 20 + index * 9, 720);
  if (!start) return AHEAD.test(name) || END.test(name) ? at(column, cycle(DAYS, index), cycle(MINUTES, index)) : ago(column, age);
  if (!END.test(name)) return at(column, start.day, start.minute);
  if (column.date === 'day') return day(start.day + 2 + (index % 4));
  // What is booked says how long it takes.
  const length = [...story.near.values()].flatMap((row) => Object.entries(row)).find(([key, value]) => /duration|minutes/i.test(key) && typeof value === 'number' && value > 0 && value <= 240)?.[1];
  return at(column, start.day, start.minute + (typeof length === 'number' ? length : 60));
}

/** Numbers by the name of their column: the lowest, the highest, and the steps in between. */
const NUMBERS: [name: RegExp, low: number, high: number, step: number][] = [
  [/(longest|best|max)_?streak/, 21, 45, 1],
  [/per_?week|weekly/, 2, 7, 1],
  [/per_?day|daily/, 1, 4, 1],
  [/reorder|threshold|minimum|(^|_)min_/, 5, 20, 5],
  [/percent|progress|completion|acceptance|accuracy|(^|_)(rate|ratio)$|battery|humidity/, 35, 95, 5],
  [/servings|guests|party_?size|persons|adults|copies|portions/, 2, 6, 1],
  [/capacity|max_|(^|_)seats?|limit/, 10, 60, 5],
  [/stock|inventory|available|remaining|on_?hand/, 4, 80, 4],
  [/runtime|latency|response_?time|_ms$/, 40, 220, 4],
  [/memory|_kb$/, 14000, 32000, 400],
  [/bytes|file_?size/, 120000, 4800000, 40000],
  [/effect|cooldown|_seconds$|(^|_)seconds/, 5, 20, 5],
  [/(^|_)hours?($|_)/, 1, 8, 1],
  [/(^|_)days?($|_)/, 2, 14, 1],
  [/duration|minutes|prep|cook_?time|length|time_?spent|reading_?time/, 30, 90, 15],
  [/heart|pulse|bpm/, 96, 158, 2],
  [/elevation|altitude|ascent|climb/, 120, 980, 20],
  [/distance|(^|_)km|miles/, 3, 24, 0.5],
  [/steps/, 4000, 12000, 250],
  [/calorie|kcal/, 180, 720, 20],
  [/protein|carb|fat$|fib(er|re)|sugar/, 4, 42, 1],
  [/weight/, 55, 82, 0.5],
  [/height/, 158, 192, 1],
  [/temperature|temp$/, 12, 27, 1],
  [/(^|_)age$/, 19, 64, 1],
  [/discount/, 5, 25, 5],
  [/views|clicks|likes|plays|downloads|followers|visits|shares|impressions|subscribers|members/, 12, 940, 1],
  [/speed|density|intensity|difficulty|level|energy|mood|priority/, 1, 5, 1],
  [/streak/, 2, 19, 1],
  [/bed/, 1, 3, 1],
  [/bath/, 1, 2, 1],
  [/pages/, 96, 480, 8],
  [/version/, 1, 3, 1],
  [/count$|^total_|^number_of|^num_/, 3, 48, 1],
];
const MONEY = /price|cost|amount|total|fee|sum$|balance|revenue|salary|spent|income|tax|(^|_)(value|rate)/;

function numberValue(column: AppColumn, story: Story, row: Row): number {
  const { table, index, thing, near } = story;
  const name = plainName(column.name);
  const round = (value: number) => (column.whole ? Math.round(value) : value);
  if (isStars(table, column)) return cycle(REVIEWS, index)[0];
  if (column === scoreColumn(table) || /^(xp|elo|karma|points|score)$/.test(name)) return [1720, 1910, 1560, 1835, 1490, 1640, 1385, 1270, 1150, 990, 870, 720][index % 12];
  if (/^(rating|stars|average_?rating|avg_?rating)$/.test(name)) return round(between(4, 4.9, 0.1, index, name));
  if (/quantity|qty/.test(name) && !/hand|stock|available|left|remaining/.test(name)) return cycle([1, 2, 1, 1, 3, 2], index);
  if (/progress|percent|completion/.test(name) && story.isOver) return 100;
  if (/lat(itude)?$/.test(name)) return cycle(PLACES, index).at[0];
  if (/(lng|lon|longitude)$/.test(name)) return cycle(PLACES, index).at[1];
  if (/(^|_)year/.test(name)) return thing?.year ?? between(2015, 2025, 1, index, name);
  if (new RegExp(`^((${words(nounsOf(table).one).join('_?')}|level|step|chapter|lesson|round|week|sort|display|day)_?)?(number|no|index|position|order|rank)$`).test(name)) return story.place;
  if (/(order|invoice|ticket|tracking|reference)_?(number|no)$/.test(name)) return 2041 - index;
  if (/budget|monthly_limit|spending_limit/.test(name)) return between(80, 400, 20, index, name);
  if (MONEY.test(name) && !/count|percent|(^|_)rate$/.test(name)) {
    const known = [...near.values()].flatMap((row) => Object.entries(row)).find(([key, value]) => typeof value === 'number' && /price|total|amount|fee|cost/i.test(key))?.[1] as number | undefined;
    const quantity = Object.entries(row).find(([key, value]) => /^(quantity|qty|seats|tickets|guests)$/i.test(key) && typeof value === 'number')?.[1] as number | undefined;
    const value = thing?.price ?? (known === undefined ? between(12, 96, 4, index, name) : known * (/unit|each/.test(name) ? 1 : quantity ?? 1));
    return /cents/.test(name) ? Math.round(value * 100) : round(value);
  }
  const [, low, high, step] = NUMBERS.find(([of]) => of.test(name)) ?? [/./, 1, 12, 1];
  return round(between(low, high, column.whole ? Math.max(1, step) : step, index, name));
}

function flagValue(column: AppColumn, story: Story): boolean {
  const name = plainName(column.name);
  if (/done|complet|check|finish|sent|read$|paid|deliver|resolved|passed|correct|attended/.test(name)) return story.isOver;
  if (/hidden|deleted|archived|blocked|banned|private|draft|cancel|spam|admin|locked|expired|muted|sold/.test(name)) return false;
  if (/favou?rite|featured|pinned|starred|important|recurring|liked|saved/.test(name)) return story.index % 3 === 0;
  return story.index % 5 !== 4;
}

/** One of several values, so that finished rows are not planned for next week. */
function choiceValue(values: string[], { isOver, start, index }: Story): string {
  const failed = values.find((value) => FAILED.test(value));
  if (failed && index % 6 === 5) return failed;
  const good = values.filter((value) => !FAILED.test(value));
  const fitting = good.filter((value) => DONE.test(value) === isOver);
  return cycle(start && fitting.length ? fitting : good.length ? good : values, index);
}

function textValue(column: AppColumn, story: Story, use: { isName: boolean; isFirstLong: boolean; isNumbered: boolean }): string | undefined {
  const { table, index, thing, person } = story;
  const name = plainName(column.name);
  const people = person ?? cycle(PEOPLE, index + 1);
  const place = cycle(PLACES, index);
  const title = thing?.name ?? (person ? `${person.first} ${person.last}` : `${sentence(nounsOf(table).one)} ${index + 1}`);
  const allowed = allowedValues(column);
  if (allowed.length) return choiceValue(allowed, story);
  if (PICTURE.test(column.name)) return `picture:${thing?.sign ?? person?.sign ?? cycle(SIGNS, index)}`;
  if (/^colou?r(_code|_hex)?$|^hex$/.test(name) && !/product|item|variant|cloth|car|vehicle|bike/.test(nameOf(table))) return cycle(['#2f7d5b', '#c2703d', '#3d6fc2', '#a3487a', '#8a7a2f', '#4a5a6a'], index);
  if (/(^|_)(icon|emoji)$/.test(name)) return thing?.sign ?? cycle(SIGNS, index);
  if (/e?mail/.test(name)) return person || /user|customer|client/.test(name) ? `${people.handle}@example.com` : `hello@${slug(title)}.example`;
  if (/phone|mobile|(^|_)tel|fax|whatsapp/.test(name)) return `+1 555 01${String(20 + index * 7).padStart(2, '0')}`;
  if (/^first_?name$/.test(name)) return people.first;
  if (/^(last|family)_?name$|surname/.test(name)) return people.last;
  if (/user_?name|nick_?name|handle|(^|_)login$/.test(name)) return people.handle;
  if (isWebAddress(column)) return `https://example.com/${/short/.test(name) ? slug(title).slice(0, 1) + (index + 3) + slug(title).slice(-2) : slug(title)}`;
  if (/slug/.test(name)) return slug(title);
  if (/domain|host$/.test(name)) return 'links.example.com';
  if (/(^|_)ip(_address)?$/.test(name)) return `192.0.2.${14 + index}`;
  if (/^(country|nationality)$|_country$/.test(name)) return place.country;
  if (/zip|postal|post_?code/.test(name)) return place.zip;
  if (/city|town/.test(name)) return place.city;
  if (/address|street/.test(name)) return /street/.test(name) ? place.street : `${place.street}, ${place.city}`;
  if (/location|venue|region|(^|_)place$|destination|origin$/.test(name) && !use.isName) return place.city;
  const setting = SETTINGS.find(([of]) => of.test(name))?.[1];
  if (/language/.test(name) && /submission|snippet|problem|solution|repository|code/.test(nameOf(table))) return cycle(['python', 'typescript', 'java'], index);
  if (/status|(^|_)state$|(^|_)stage$|(^|_)phase$/.test(name)) return choiceValue(STATES.find(([of]) => of.test(nameOf(table)))![1], story);
  if (person && /^(title|headline)$/.test(name)) return cycle(['Designer', 'Teacher', 'Photographer', 'Engineer', 'Cook'], index);
  if (/(^|_)(category|genre|cuisine|kind|type|topic|subject|group|section|species|variety|industry|sector)(_?name)?$/.test(name) && !use.isName) return thing?.group ?? (setting ? cycle(setting, index) : undefined);
  if (/author|artist|director|creator|instructor|teacher|speaker|host|assignee|sender|recipient|player|person|customer|client|contact|guest|doctor|trainer|(^|_)by$|owner|member|user|patient|student/.test(name)) {
    return thing?.by ?? `${people.first} ${people.last}`;
  }
  if (/compan|employer|organi[sz]ation|brand|vendor|supplier|publisher|manufacturer/.test(name)) return cycle(['Linden Print Shop', 'Harbour Coffee', 'Studio Brightside', 'Marlow Furniture', 'Solway Bikes'], index);
  if (/sku|(^|_)code$|barcode|serial|tracking|reference|(order|invoice|ticket)_?(number|no)$/.test(name)) return `${slug(title).replace(/-.*/, '').slice(0, 3).toUpperCase()}-${1042 + index}`;
  if (/isbn/.test(name)) return `978-0-00-00${1000 + index}-0`;
  if (/source_?code|solution|snippet/.test(name)) return "return text.split('').reverse().join('');";
  if (/caption|(^|_)alt(_|$)/.test(name)) return cycle(CAPTIONS, index);
  if (/answer|translation|definition|(^|_)back$/.test(name) && thing?.about) return thing.about;
  if (isLong(column) && !use.isName) {
    if (/review|feedback|testimonial|rating/.test(nameOf(table))) return cycle(REVIEWS, index)[1];
    if (use.isFirstLong && thing?.about) return use.isNumbered ? `${thing.name}. ${thing.about}` : thing.about;
    if (/comment|message|reply|chat|conversation/.test(`${nameOf(table)} ${name}`)) return cycle(MESSAGES, index);
    if (person && /bio|about/.test(name)) return cycle(['Usually outside, sometimes at a desk.', 'Collects maps and good coffee.', 'New here, and glad to be.', 'Makes things out of wood.', 'Early mornings, long walks.'], index);
    return undefined;
  }
  if (use.isName && (thing || person)) return title;
  if (setting) return cycle(setting, index);
  return use.isName ? `${/^(name|title|label)$|_(name|title)$/.test(name) ? sentence(nounsOf(table).one) : labelOf(column.name)} ${index + 1}` : undefined;
}

function listValue(column: AppColumn, story: Story): unknown[] {
  const name = plainName(column.name);
  const { index, thing } = story;
  if (column.type === 'number[]') return [12, 18, 9, 24];
  if (column.type === 'boolean[]') return [true, false];
  if (column.type !== 'string[]') return [];
  if (PICTURE.test(column.name) || /image|photo|picture/.test(name)) return [`picture:${thing?.sign ?? cycle(SIGNS, index)}`];
  if (/user|member|participant|assignee|attendee/.test(name)) return [ME];
  if (/option|choice|answer/.test(name)) {
    const answers = story.things.flatMap(({ about }) => about ?? []);
    return answers.length > 2 ? [0, 1, 2].map((step) => cycle(answers, index - (index % 3) + step)) : ['Yes', 'No', 'Not sure'];
  }
  if (/ingredient/.test(name)) return ['Olive oil', 'Garlic', 'Lemon'];
  if (/step|instruction/.test(name)) return ['Get everything ready.', 'Mix it well.', 'Leave it to rest for ten minutes.'];
  if (/feature|benefit|amenit/.test(name)) return cycle([['Quiet', 'Near the station'], ['Good for groups'], ['Garden', 'Free Wi-Fi']], index);
  if (/tag|label|keyword|categor|topic|genre|interest|skill/.test(name)) return thing?.group ? [thing.group] : cycle([['New'], ['Popular', 'New'], ['Seasonal']], index);
  return [];
}

function jsonValue(column: AppColumn, row: Row): Record<string, unknown> {
  const name = plainName(column.name);
  if (/referr|source|countr|device|browser|breakdown/.test(name)) {
    const total = Object.values(row).find((value): value is number => typeof value === 'number' && value > 9) ?? 80;
    const [first, second] = [Math.round(total * 0.52), Math.round(total * 0.31)];
    return { Newsletter: first, Search: second, Friends: total - first - second };
  }
  if (/hours/.test(name)) return { 'Monday to Friday': '9:00–18:00', Saturday: '10:00–14:00' };
  return /address|location/.test(name) ? { street: PLACES[0].street, city: PLACES[0].city } : {};
}

// ─── Rows ──────────────────────────────────────────────────

/** Tables whose rows only name a group of others, such as the categories of products. */
const GROUPS = /(category|genre|cuisine|kind|type|topic|collection|section|tag|label)$/;

/** What a table is about. A category is one of the things in it. */
function subjectOf(table: AppTable, plan: AppPlan): Thing[] | undefined {
  const { tables } = plan;
  const name = nameOf(table);
  const pointsHere = (other: AppTable) => referencesOf(other, tables).some(({ target }) => target === table);
  // Rooms are for people who talk, or for people who sleep.
  const isTalk = /room$/.test(name) && tables.some((other) => /message|chat/i.test(other.name) && pointsHere(other));
  const own = thingsFor(isTalk ? 'channel' : name) ?? (/^(item|entry|record)$/.test(name) ? thingsFor(words(plan.name).map(singular).join('_')) : undefined);
  if (!GROUPS.test(name) || (own && !/(tag|label)$/.test(name))) return own;
  const members = tables.filter((other) => other !== table && (pointsHere(other)
    || tables.some((between) => between !== other && pointsHere(between) && referencesOf(between, tables).some(({ target }) => target === other))));
  const all = members.map((other) => thingsFor(nameOf(other))?.filter(({ group }) => group) ?? []).find((list) => list.length);
  return all?.filter(({ group }, index) => all.findIndex((thing) => thing.group === group) === index).map(({ group, sign }) => ({ name: group!, sign })) ?? own;
}

/** The example rows of an app as the file for the preview, or null when it stores nothing. */
export function makeExamples(plan: AppPlan): string | null {
  const { tables, endpoints } = plan;
  const people = peopleTable(tables);
  const rows = new Map<AppTable, Row[]>();
  const stories = new Map<Row, Story>();
  const personIds = [ME, ...Array.from({ length: PEOPLE_SHOWN - 1 }, (_, index) => `${people ? words(people.type).join('-') : 'person'}-${index + 2}`)];
  /** People in several tables, such as staff and clients, are not the same ones. */
  let nextPerson = 1;

  for (const table of inOrder(tables)) {
    const name = nameOf(table);
    const isPeople = table === people;
    const references = referencesOf(table, tables).filter(({ column, target }) => column.name !== table.owner && target !== people && rows.get(target)?.length);
    const toPeople = referencesOf(table, tables).filter(({ column, target }) => column.name !== table.owner && target === people);
    const naming = namingColumns(table);
    // A log of what was done has no names of its own.
    const isNamed = naming.columns.length > 0 && !allowedValues(naming.columns[0]).length && (naming.isName || isLong(naming.columns[0]));
    const things = isPeople || !isNamed ? undefined : subjectOf(table, plan);
    const arePersons = isPeople || (!things && IS_PEOPLE.test(name));
    const firstPerson = isPeople ? 0 : nextPerson;
    const [parent] = references;
    const parents = parent ? rows.get(parent.target)! : [];
    // Everyone sees these, so they are not only one's own.
    const hasParts = tables.some((other) => other !== table && referencesOf(other, tables).some(({ target }) => target === table));
    const isReview = /(review|rating|feedback|testimonial)$/.test(name);
    const isSaid = SAID.test(table.name) && authorsOf(plan).has(table);
    const isName = (column: AppColumn) => naming.isName && naming.columns.includes(column);
    const [firstLong] = table.columns.filter((column) => isLong(column) && !isName(column));
    const start = startColumn(table, Boolean(parent) && !isNamed);
    const isShared = Boolean(publicCondition(table)) || endpoints.some((endpoint) => endpoint.table === table && ((!endpoint.auth && (endpoint.kind === 'list' || endpoint.kind === 'item')) || (endpoint.kind === 'list' && endpoint.parent)));
    /** The groups of what is above, such as the kitchens of restaurants, which say what fits where. */
    const groups = new Set(parents.map((row) => stories.get(row)!.thing?.group));
    const arePaired = things !== undefined && things.filter(({ group }) => group && groups.has(group)).length * 2 >= things.length;
    const isLinkOnly = parent !== undefined && table.columns.every((column) => column.name === 'id' || column.name === table.owner || MADE_AT.test(column.name) || targetOf(column, tables));
    const isOnce = isLinkOnly || (parent !== undefined && ONCE.test(name));
    // The steps of a recipe are only seen with it.
    const areParts = parent !== undefined && references.length === 1 && !arePaired && !isOnce && !ONE_EACH.test(name) && !ONLY_ONE.test(name) && !(isReview && ownership(parent.target, tables))
      && !endpoints.some((endpoint) => endpoint.table === table && endpoint.kind === 'list' && !endpoint.parent);
    /** For each row, the row above that it is a part of. */
    const places = areParts ? parents.flatMap((row, index) => Array.from({ length: SHARES[index] ?? 0 }, () => row)).slice(0, MOST_PARTS) : [];
    const count = areParts ? places.length : Math.min(MOST, ONLY_ONE.test(name) ? Math.max(1, table.owner ? 1 : parents.length)
      : isPeople ? PEOPLE_SHOWN
        : arePersons ? 4
          : parent && ONE_EACH.test(name) ? parents.length
            : isOnce && references.length === 1 && table.owner && !isShared ? Math.ceil(parents.length / 2)
            : things ? things.length
              // Not everything that was ordered has a review yet.
              : parent && isReview && ownership(parent.target, tables) ? Math.max(1, parents.length - 1)
                : parent ? (hasParts && !start ? 5 : Math.min(table.owner && !isShared ? 8 : MOST, Math.max(6, parents.length * 2))) : scoreColumn(table) ? 8 : 5);
    if (arePersons && !isPeople) nextPerson += count;

    const made: Row[] = [];
    const taken = new Set<string>();
    for (let index = 0; index < count; index++) {
      const near = new Map<AppTable, Row>(areParts ? [[parent.target, places[index]]] : []);
      const group = () => (things?.[index % things.length] ?? [...near.values()].map((row) => stories.get(row)!.thing).find((thing) => thing?.group))?.group;
      for (const { target } of references) {
        if (near.has(target)) continue;
        const all = rows.get(target)!;
        const same = !group() ? undefined
          : GROUPS.test(nameOf(target)) ? all.find((row) => stories.get(row)!.thing?.name === group())
            : arePaired && target === parent.target ? all.find((row) => stories.get(row)!.thing?.group === group()) : undefined;
        if (same) {
          near.set(target, same);
          continue;
        }
        // An order at a restaurant has dishes of that restaurant.
        const fitting = all.filter((row) => [...near].every(([other, chosen]) => referencesOf(target, tables).every(({ column, target: shared }) => {
          const same = shared === other ? chosen.id : chosen[referencesOf(other, tables).find((item) => item.target === shared && item.target !== people)?.column.name ?? ''];
          return same === undefined || row[column.name] === same;
        })));
        const list = fitting.length ? fitting : all;
        // The first reference goes round. The others differ from row to row, so that nothing comes twice.
        const first = near.size === 0;
        const round = first ? index * (isOnce && count < all.length ? 2 : 1) + Number(isReview && all.length > count) : Math.floor(index / parents.length) + index;
        const choice = Array.from({ length: list.length }, (_, step) => cycle(list, round + step))
          .find((row) => first || !taken.has([...near.values(), row].map(({ id }) => id).join('|'))) ?? cycle(list, round);
        near.set(target, choice);
      }
      const together = [...near.values()].map(({ id }) => id).join('|');
      if (isOnce && !isShared && taken.has(together)) continue;
      taken.add(together);
      const above = [...near.values()].map((row) => stories.get(row)!);
      const time = above.find((item) => item.start);
      const isReminder = /remind|notification|alert/.test(name) && time?.start;
      const own = start && !(isReminder && time) ? { day: cycle(DAYS, index), minute: cycle(MINUTES, index) }
        : isReminder && time ? { day: time.start!.day - 1, minute: time.start!.minute } : undefined;
      // What belongs to something comes after it, and at once if it is what was paid for it.
      const before = Math.min(...above.map((item) => item.age));
      const isCatalog = isPeople || (things !== undefined && !table.owner);
      const age = isCatalog ? 1700 + cycle(AGES, index) : (things || arePersons) && hasParts ? 200 + cycle(AGES, index) : above.length && ONE_EACH.test(name) ? before : Math.min(cycle(AGES, index), Math.max(1, before * 0.7));
      const story: Story = {
        table, index, age, near,
        things: things ?? [],
        place: parent ? made.filter((other) => other[parent.column.name] === near.get(parent.target)!.id).length + 1 : index + 1,
        ...(things ? { thing: things[index % things.length] } : arePersons ? { person: cycle(PEOPLE, firstPerson + index) } : {}),
        ...(own ? { start: own } : {}),
        isOver: own ? own.day < 0 : index % 3 === 2,
      };
      // Hardly anybody reviews the same thing twice.
      const about = (other: Row) => !parent || other[parent.column.name] === near.get(parent.target)!.id;
      const silent = !isSaid ? [] : [personIds[1], ME, ...personIds.slice(2)].filter((id) => !made.some((other) => other[table.owner!] === id && about(other)));
      const row: Row = { id: isPeople ? personIds[index] : `${words(table.type).join('-')}-${count > 9 ? String(index + 1).padStart(2, '0') : index + 1}` };
      const shown = publicCondition(table);
      for (const column of table.columns) {
        const reference = references.find((item) => item.column === column);
        const person = toPeople.find((item) => item.column === column);
        const value = column.name === 'id' ? row.id
          : column.name === table.owner ? (silent.length ? cycle(silent, index) : isShared ? cycle(personIds, index % 2 ? 0 : 1 + index / 2) : ME)
            : reference ? near.get(reference.target)!.id
              : person ? cycle(personIds.filter((id) => id !== row[table.owner ?? '']), index + toPeople.indexOf(person) + 1)
                : targetOf(column, tables) ? undefined
                  : shown?.column === column.name && index % 4 !== 3 ? (column.type === 'boolean' ? shown.value === 'true' : JSON.parse(shown.value.replace(/^'|'$/g, '"')))
                    : column.json ? (isOptional(column) && !/referr|source/.test(column.name) ? undefined : jsonValue(column, row))
                      : column.type.endsWith('[]') ? listValue(column, story)
                        : column.date ? (isOptional(column) && FINISHED.test(plainName(column.name)) && !(story.isOver && !/cancel|archiv|delet/.test(plainName(column.name))) ? undefined : dateValue(column, story))
                          : column.type === 'number' ? numberValue(column, story, row)
                            : column.type === 'boolean' ? flagValue(column, story)
                              : textValue(column, story, { isName: isName(column), isFirstLong: column === firstLong, isNumbered: naming.columns[0]?.type === 'number' });
        // Better nothing than something that means nothing.
        if (value !== undefined) row[column.name] = value;
        else if (!isOptional(column)) row[column.name] = `${labelOf(column.name)} ${index + 1}`;
      }
      made.push(row);
      stories.set(row, story);
    }
    rows.set(table, made);
  }
  addUp(plan, rows);
  return readExamples(JSON.stringify(Object.fromEntries([...rows].map(([table, list]) => [table.name, list]))), plan, MOST_PARTS);
}

/** Makes the totals of orders fit what was ordered, and payments fit the totals. */
function addUp(plan: AppPlan, rows: Map<AppTable, Row[]>): void {
  const shop = shopOf(plan);
  if (!shop) return;
  const { order, product, price, lines } = shop;
  const totals = order.columns.filter((column) => column.type === 'number' && /total|amount|sum|price/i.test(column.name));
  const cost = (line: Row) => Number(line[lines.quantity]) * Number(rows.get(product)!.find(({ id }) => id === line[lines.product])?.[price.name]);
  for (const row of rows.get(order)!) {
    const total = rows.get(lines.table)!.filter((line) => line[lines.order] === row.id).reduce((sum, line) => sum + cost(line), 0);
    totals.forEach(({ name }) => { row[name] = Number(total.toFixed(2)); });
    order.columns.filter((column) => column.type === 'number' && /tax|fee|discount|shipping|tip/i.test(column.name)).forEach(({ name }) => { row[name] = 0; });
  }
  if (lines.price) for (const line of rows.get(lines.table)!) line[lines.price] = rows.get(product)!.find(({ id }) => id === line[lines.product])?.[price.name];
  const [total] = totals;
  for (const [table, list] of total ? rows : []) {
    const toOrder = table === lines.table ? undefined : table.columns.find((column) => targetOf(column, plan.tables) === order);
    const amount = toOrder && table.columns.find((column) => column.type === 'number' && /amount|total/i.test(column.name));
    if (amount) for (const row of list) row[amount.name] = rows.get(order)!.find(({ id }) => id === row[toOrder.name])?.[total.name];
  }
}

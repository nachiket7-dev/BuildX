import { matchTerms, type TermGroup } from '../termMatch';
import type { Blueprint } from '../types';
import { NEUTRAL_THEME, type Theme } from './kit';

/**
 * Looks for an app that no designer and no AI has worked on yet. What an app is about decides which
 * one it gets, so a game does not look like a shop. The AI's own choice replaces it later.
 */

const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const DARK = { good: '110 214 140', warning: '240 190 90', bad: '255 138 128' };

/** An app gets one of the accents, so that two apps on the same subject can differ. */
type Look = Omit<Partial<Theme>, 'accent'> & { accents: string[] };

export const LOOKS: TermGroup<Look>[] = [
  {
    // Games: a dark hall with one bright colour.
    value: { ...DARK, canvas: '14 16 27', surface: '24 27 42', line: '52 57 82', ink: '240 242 250', muted: '168 173 196', accents: ['190 242 100', '94 226 240', '255 205 84', '255 158 205'], 'on-accent': '20 24 10', 'radius-card': '1rem', 'heading-weight': '750' },
    strong: ['games?', 'gaming', 'gamers?', 'arcade', 'puzzles?', 'snake', 'chess', 'esports?', 'tournaments?'],
    weak: ['players?', 'levels?', 'high ?scores?', 'leaderboards?', 'power-?ups?', 'multiplayer', 'quests?'],
  },
  {
    // Tools for developers: like an editor.
    value: { ...DARK, canvas: '13 17 23', surface: '22 27 34', line: '52 59 68', ink: '232 238 244', muted: '156 166 177', accents: ['121 176 255', '104 222 150', '196 170 255'], 'on-accent': '10 18 30', 'radius-control': '0.375rem', 'radius-card': '0.5rem', 'font-display': MONO, 'heading-spacing': '-0.03em' },
    strong: ['developers?', 'devops', 'devtools?', 'coding', 'code editor', 'programming', 'programmers?', 'source code', 'code reviews?', 'git', 'github', 'gitlab', 'deployments?', 'observability', 'algorithms?'],
    weak: ['code', 'apis?', 'servers?', 'logs?', 'compilers?', 'terminal', 'debug\\w*', 'monitoring', 'infrastructure'],
  },
  {
    value: { canvas: '253 249 244', line: '236 226 214', ink: '44 29 20', muted: '112 90 76', accents: ['180 60 18', '160 30 70', '78 94 20'], 'radius-control': '0.625rem', 'radius-card': '1rem' },
    strong: ['food\\w*', 'recipes?', 'restaurants?', 'cooking', 'meals?', 'dish(?:es)?', 'kitchens?', 'bak(?:ery|ing)', 'cafes?', 'coffee', 'grocer(?:y|ies)', 'dining'],
    weak: ['menus?', 'ingredients?', 'chefs?', 'delivery', 'taste', 'eat(?:ing)?'],
  },
  {
    // For reading and writing: like paper.
    value: { canvas: '251 249 244', surface: '255 254 251', line: '230 224 210', ink: '37 33 27', muted: '103 95 82', accents: ['128 54 30', '32 84 66', '40 66 112'], 'radius-control': '0.25rem', 'radius-card': '0.375rem', 'font-display': SERIF, 'heading-weight': '600' },
    strong: ['blogs?', 'blogging', 'bloggers?', 'essays?', 'articles?', 'magazines?', 'newsletters?', 'books', 'book ?(?:clubs?|shel(?:f|ves)|stores?)', 'reading', 'readers?', 'writers?', 'writing', 'poems?', 'poetry', 'journal(?:s|ing)?', 'diary', 'librar(?:y|ies)'],
    weak: ['posts?', 'authors?', 'stories', 'notes?', 'drafts?', 'news', 'publish\\w*', 'write', 'read'],
  },
  {
    value: { canvas: '249 248 253', line: '228 224 240', ink: '33 26 50', muted: '96 88 118', accents: ['101 48 200', '24 84 196', '172 32 96'], 'radius-control': '0.625rem', 'radius-card': '1rem' },
    strong: ['learn(?:ing)?', 'courses?', 'education\\w*', 'students?', 'teachers?', 'schools?', 'class(?:es|rooms?)?', 'tutors?', 'tutoring', 'quiz(?:zes)?', 'study', 'studying', 'exams?', 'flash ?cards?', 'universit(?:y|ies)'],
    weak: ['lessons?', 'grades?', 'homework', 'training'],
  },
  {
    value: { canvas: '245 250 248', line: '212 228 223', ink: '18 36 33', muted: '76 98 93', accents: ['13 107 99', '32 112 52', '26 98 158'] },
    strong: ['health\\w*', 'medical', 'medications?', 'patients?', 'doctors?', 'clinics?', 'clinical', 'fitness', 'workouts?', 'wellness', 'meditation', 'therap(?:y|ists?)', 'nutrition', 'gyms?', 'yoga', 'habits?', 'sleep', 'symptoms?'],
    weak: ['exercises?', 'calories', 'streaks?', 'moods?', 'runs?', 'running'],
  },
  {
    value: { canvas: '245 249 252', line: '212 224 234', ink: '17 34 48', muted: '77 96 111', accents: ['3 95 145', '8 106 106', '66 74 184'], 'radius-card': '1rem' },
    strong: ['travel\\w*', 'trips?', 'hotels?', 'flights?', 'vacations?', 'itinerar(?:y|ies)', 'tourists?', 'tourism', 'appointments?', 'bookings?', 'reservations?', 'salons?', 'rentals?', 'real estate', 'propert(?:y|ies)'],
    weak: ['book', 'schedul\\w*', 'calendars?', 'destinations?', 'staff', 'rooms?', 'listings?'],
  },
  {
    // Shops leave the colour to what they sell.
    value: { canvas: '255 255 255', surface: '255 255 255', line: '228 228 228', ink: '22 22 22', muted: '96 96 96', accents: ['22 22 22'], 'radius-control': '0.25rem', 'radius-card': '0.25rem' },
    strong: ['shops?', 'shopping', '\\w*commerce', 'ecom\\w*', 'online stores?', 'storefronts?', 'marketplaces?', 'boutiques?', 'fashion'],
    weak: ['carts?', 'checkout', 'products?', 'stores?', 'catalog(?:ue)?', 'orders?'],
  },
  {
    value: { canvas: '253 248 250', line: '239 224 231', ink: '46 20 34', muted: '114 84 99', accents: ['176 22 86', '124 48 190', '186 54 20'], 'radius-control': '0.75rem', 'radius-card': '1.125rem' },
    strong: ['social', 'dating', 'chat(?:s|ting)?', 'messag(?:es?|ing)', 'messenger', 'communit(?:y|ies)', 'events?', 'concerts?', 'part(?:y|ies)', 'weddings?', 'music', 'photos?', 'festivals?'],
    weak: ['friends?', 'followers?', 'feeds?', 'likes?', 'comments?', 'groups?', 'invit\\w+'],
  },
  {
    value: { canvas: '246 248 251', line: '219 225 234', ink: '16 24 40', muted: '80 92 112', accents: ['28 74 204', '10 106 78', '88 60 186'] },
    strong: ['financ(?:e|es|ial)', 'budgets?', 'budgeting', 'expenses?', 'invoices?', 'invoicing', 'accounting', 'bank(?:ing|s)?', 'invest\\w*', 'crm', 'sales', 'stock', 'inventor(?:y|ies)', 'warehouses?', 'payroll'],
    weak: ['money', 'payments?', 'transactions?', 'customers?', 'clients?', 'deals?', 'suppliers?', 'spending', 'reports?'],
  },
  {
    value: { canvas: '248 248 251', line: '226 226 236', ink: '27 26 44', muted: '90 89 112', accents: ['72 62 196', '10 100 170', '160 40 120'] },
    strong: ['tasks?', 'to-?dos?', 'projects?', 'productivity', 'kanban', 'teams?', 'collaborat\\w+', 'planner', 'planning', 'workspaces?', 'urls?', 'links?', 'bookmarks?'],
    weak: ['boards?', 'goals?', 'deadlines?', 'reminders?', 'dashboards?', 'analytics', 'share', 'sharing'],
  },
];

export function themeFor(bp: Pick<Blueprint, 'appName' | 'description' | 'screens' | 'schema'>): Theme {
  // Name and description say what an app is. Its pages and tables only support that.
  const supporting = [...bp.screens.map((screen) => screen.name), ...bp.schema.map(({ table }) => table.replace(/_/g, ' '))].join(' ');
  const found = matchTerms(LOOKS, `${bp.appName} ${bp.description}`, supporting);
  if (!found) return NEUTRAL_THEME;
  const { accents, ...look } = found;
  const number = [...bp.appName].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 65_521, 7);
  return { ...NEUTRAL_THEME, ...look, accent: accents[number % accents.length] };
}

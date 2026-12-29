import { signInLinkFile } from '../accounts';
import { shopOf, type AppPlan, type AppScreen } from '../appPlan';
import type { Contract } from '../contract';
import { detailsPage } from './details';
import { listPage } from './list';
import { overviewPage } from './overview';
import { PageCode } from './parts';
import { addToCartFile, cartFile, cartPage, checkoutPage } from './shop';
import { createPage, editPage, plannedPage, profilePage, settingsPage } from './single';

/**
 * Pages that work without AI, straight from what the blueprint says about the data of the app. A
 * new app starts with them, and a page that the AI could not write keeps this version.
 */
export function simplePage(screen: AppScreen, plan: AppPlan, contract: Contract): string {
  const page = new PageCode(screen, plan, contract);
  switch (screen.page.kind) {
    case 'entrance':
      return `${plan.next ? "'use client';\n\n" : ''}import SignInForm from '${plan.next ? '../SignInForm' : '../components/SignInForm'}';

export default function ${page.component}() {
  return <SignInForm mode="${screen.entrance}" />;
}
`;
    case 'list': return listPage(page);
    case 'details': return detailsPage(page);
    case 'overview': return overviewPage(page);
    case 'create': return createPage(page);
    case 'edit': return editPage(page);
    case 'settings': return settingsPage(page);
    case 'profile': return profilePage(page);
    case 'cart': return cartPage(page);
    case 'checkout': return checkoutPage(page);
    default: return plannedPage(page);
  }
}

/**
 * Files that several pages share. Visitors are led to signing in where they can look around, but
 * need an account for more. An app without a shop has no cart.
 */
export function sharedFiles(plan: AppPlan): Record<string, string> {
  const shop = shopOf(plan);
  const hasVisitors = plan.accounts !== null && plan.screens.some((screen) => !screen.entrance && !screen.auth) && plan.endpoints.some((endpoint) => endpoint.auth);
  return {
    ...(hasVisitors ? { 'frontend/src/components/SignInLink.tsx': signInLinkFile(plan) } : {}),
    ...(shop ? { 'frontend/src/lib/cart.ts': cartFile(plan, shop), 'frontend/src/components/AddToCart.tsx': addToCartFile(plan.next) } : {}),
  };
}

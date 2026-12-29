import { Link, type LinkProps } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

/** The way to someone's own projects, or to the sign-in page when nobody is signed in. */
export function AccountLink(props: Omit<LinkProps, 'to' | 'children'>) {
  const { user } = useAuth();
  return (
    <Link {...props} to={user ? '/gallery?scope=mine' : '/login'}>
      {user ? 'My projects' : 'Sign in'}
    </Link>
  );
}

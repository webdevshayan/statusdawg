import AuthForm from '../_components/AuthForm';

/** Login page (client form -> POST /api/auth/login). */
export default function LoginPage() {
  return <AuthForm mode="login" />;
}

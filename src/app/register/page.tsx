import AuthForm from '../_components/AuthForm';

/** Registration page (client form -> POST /api/auth/register). */
export default function RegisterPage() {
  return <AuthForm mode="register" />;
}

import { redirect } from 'next/navigation';

export default function StrategiesRedirectPage() {
  redirect('/terminal?tab=bots');
}

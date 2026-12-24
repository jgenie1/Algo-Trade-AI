import { redirect } from 'next/navigation';

export default function StrategyDetailRedirectPage() {
  redirect('/terminal?tab=bots');
}

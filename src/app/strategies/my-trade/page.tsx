import { redirect } from 'next/navigation';

export default function MyTradeRedirectPage() {
  redirect('/terminal?tab=bots');
}

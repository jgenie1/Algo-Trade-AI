"use client";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Home,
  LineChart,
  Settings,
  Zap
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function SidebarNav() {
  const pathname = usePathname();

  const mainNavItems = [
    { href: '/', label: 'Accueil', icon: Home },
    { href: '/terminal', label: 'Terminal & Bots 24/7', icon: Zap },
    { href: '/analysis', label: 'Analyse IA', icon: LineChart },
    { href: '/analytics', label: 'Stats & PnL', icon: BarChart3 },
  ];

  const walletNavItems = [
    { href: '/deposit', label: 'Dépôt', icon: ArrowDownLeft },
    { href: '/withdraw', label: 'Retrait', icon: ArrowUpRight },
    { href: '/settings', label: 'Paramètres', icon: Settings },
  ];

  const renderItem = (item: { href: string; label: string; icon: any }) => {
    const Icon = item.icon;
    const isActive = pathname === item.href || (item.href !== '/' && pathname.startsWith(item.href));

    return (
      <SidebarMenuItem key={item.href} className="list-none">
        <Link href={item.href} className="w-full no-underline text-inherit block">
          <SidebarMenuButton
            asChild={false}
            isActive={isActive}
            className={cn(
              "w-full font-medium transition-all duration-200 group/btn select-none",
              "h-11 px-3 rounded-xl gap-3 justify-start",
              "group-data-[collapsible=icon]:!size-10 group-data-[collapsible=icon]:!p-0 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:mx-auto",
              isActive
                ? "bg-white/[0.08] text-white font-semibold border border-white/10 shadow-[0_0_15px_rgba(194,255,12,0.08)]"
                : "text-zinc-300 hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/5"
            )}
            tooltip={{
              children: item.label,
              side: "right",
              sideOffset: 14,
              className: "bg-[#14101d] text-white border border-[#c2ff0c]/30 shadow-2xl font-body text-xs py-1.5 px-3 rounded-lg font-medium z-50"
            }}
          >
            <div className={cn(
              "size-8 group-data-[collapsible=icon]:size-10 rounded-lg group-data-[collapsible=icon]:rounded-xl flex items-center justify-center shrink-0 transition-all duration-200",
              isActive
                ? "bg-[#c2ff0c] text-black shadow-[0_0_14px_rgba(194,255,12,0.4)] font-bold scale-105"
                : "bg-white/[0.06] text-zinc-200 border border-white/5 group-hover/btn:bg-[#c2ff0c] group-hover/btn:text-black group-hover/btn:shadow-[0_0_12px_rgba(194,255,12,0.35)] group-hover/btn:scale-105 group-hover/btn:border-[#c2ff0c]/30"
            )}>
              <Icon className="h-4 w-4 stroke-[2.25]" />
            </div>

            <span className="font-body text-sm text-zinc-200 group-hover/btn:text-white group-data-[collapsible=icon]:hidden truncate">
              {item.label}
            </span>
          </SidebarMenuButton>
        </Link>
      </SidebarMenuItem>
    );
  };

  return (
    <div className="flex flex-col min-h-full justify-between px-2 group-data-[collapsible=icon]:px-1" suppressHydrationWarning>
      <div className="space-y-5 group-data-[collapsible=icon]:space-y-3">
        <div>
          <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider px-3 mb-2 block group-data-[collapsible=icon]:hidden">
            Trading
          </span>
          <SidebarMenu className="list-none p-0 m-0 space-y-1 group-data-[collapsible=icon]:space-y-2 group-data-[collapsible=icon]:items-center">
            {mainNavItems.map(renderItem)}
          </SidebarMenu>
        </div>

        <div className="hidden group-data-[collapsible=icon]:block my-2 w-6 h-[1px] bg-white/10 mx-auto" />

        <div>
          <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider px-3 mb-2 block group-data-[collapsible=icon]:hidden">
            Portefeuille
          </span>
          <SidebarMenu className="list-none p-0 m-0 space-y-1 group-data-[collapsible=icon]:space-y-2 group-data-[collapsible=icon]:items-center">
            {walletNavItems.map(renderItem)}
          </SidebarMenu>
        </div>
      </div>
    </div>
  );
}

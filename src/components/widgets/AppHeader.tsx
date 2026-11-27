'use client';

import React from 'react';
import { Home, Menu, ChevronDown } from 'lucide-react';
import { PageView } from './GlobalNavMenu';

export type HeaderTrack = 'route' | 'bus-stop';

export interface AppHeaderProps {
  track: HeaderTrack;
  title: string;
  subtitle?: React.ReactNode;
  isMenuOpen: boolean;
  onToggleMenu: () => void;
  onGoHome: () => void;
  rightSlot?: React.ReactNode;
  compact?: boolean; // For narrow sidebars like Sidebar.tsx
  className?: string;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  track,
  title,
  subtitle,
  isMenuOpen,
  onToggleMenu,
  onGoHome,
  rightSlot,
  compact = false,
  className = '',
}) => {
  const isRoute = track === 'route';

  const menuBtnClass = isRoute
    ? 'bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1E3A8A] border-[#BFDBFE]'
    : 'bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#047857] border-[#A7F3D0]';

  const titleColorClass = isRoute ? 'text-[#1E3A8A]' : 'text-[#047857]';
  const homeHoverClass = isRoute
    ? 'hover:text-[#1E3A8A] hover:bg-[#EFF6FF]'
    : 'hover:text-[#047857] hover:bg-[#ECFDF5]';

  if (compact) {
    // Compact single-column layout for 320px left sidebars (CommandCentre / BusStopAnalysis)
    return (
      <div className={`border-b border-slate-200 bg-white px-4 py-3 ${className}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onGoHome}
              title="Back to Landing Page"
              aria-label="Back to Landing Page"
              className={`p-1.5 rounded-lg text-slate-500 transition-colors ${homeHoverClass}`}
            >
              <Home className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onToggleMenu}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold uppercase tracking-wider transition-colors flex items-center gap-1.5 ${menuBtnClass}`}
            >
              <Menu className="w-3.5 h-3.5" />
              <span>Menu</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform duration-150 ${isMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
          {rightSlot && <div className="flex items-center gap-2">{rightSlot}</div>}
        </div>
        <h1 className={`mt-2.5 text-xs font-black uppercase tracking-wider leading-snug ${titleColorClass}`}>
          {title}
        </h1>
        {subtitle && <div className="mt-0.5 text-[11px] text-slate-500">{subtitle}</div>}
      </div>
    );
  }

  return (
    <header
      className={`w-full bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4 ${className}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {/* Always-present Home button */}
        <button
          type="button"
          onClick={onGoHome}
          title="Back to Landing Page"
          aria-label="Back to Landing Page"
          className={`p-2 rounded-lg text-slate-500 transition-colors shrink-0 ${homeHoverClass}`}
        >
          <Home className="w-4 h-4" />
        </button>

        {/* Standardized Track-Coloured Menu Trigger */}
        <button
          type="button"
          onClick={onToggleMenu}
          className={`px-3 py-1.5 rounded-lg border text-xs font-bold uppercase tracking-wider transition-colors flex items-center gap-1.5 shrink-0 ${menuBtnClass}`}
        >
          <Menu className="w-3.5 h-3.5" />
          <span>Menu</span>
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${isMenuOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {/* Hairline Divider */}
        <div className="h-5 w-px bg-slate-200 shrink-0 hidden sm:block" />

        {/* Page Title & Optional Subtitle */}
        <div className="min-w-0 flex flex-col">
          <span className={`text-xs sm:text-sm font-black uppercase tracking-wider truncate leading-tight ${titleColorClass}`}>
            {title}
          </span>
          {subtitle && (
            <div className="text-[11px] text-slate-500 truncate leading-tight mt-0.5">{subtitle}</div>
          )}
        </div>
      </div>

      {rightSlot && <div className="flex items-center gap-2.5 shrink-0">{rightSlot}</div>}
    </header>
  );
};

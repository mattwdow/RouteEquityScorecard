import React, { useState } from 'react';
import { RouteWaterfall } from './RouteWaterfall';
import { GlobalNavMenu, PageView } from './widgets/GlobalNavMenu';
import { Menu, ChevronDown, ArrowRight } from 'lucide-react';

interface LandingPageProps {
  onTellMeHow?: () => void;
  onJumpIn?: () => void;
  onNavigate?: (page: PageView) => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({ onTellMeHow, onJumpIn, onNavigate }) => {
  const [isNavMenuOpen, setIsNavMenuOpen] = useState(false);

  const handleGo = (page: PageView) => {
    if (onNavigate) {
      onNavigate(page);
    } else if (page === 'dashboard' && onJumpIn) {
      onJumpIn();
    } else if (page === 'scrollytelling' && onTellMeHow) {
      onTellMeHow();
    }
  };

  return (
    <main className="min-h-screen w-full flex-grow flex flex-col items-center justify-center px-4 md:px-8 py-12 md:py-20 relative overflow-hidden bg-slate-50 font-sans">
      {/* Standardized Global Navigation Menu */}
      <GlobalNavMenu
        isOpen={isNavMenuOpen}
        onClose={() => setIsNavMenuOpen(false)}
        onNavigate={onNavigate}
        activeItemIndex={0}
      />

      {/* Top Left Menu Trigger */}
      <div className="absolute top-6 left-6 z-40">
        <button
          onClick={() => setIsNavMenuOpen(!isNavMenuOpen)}
          className="px-3.5 py-2 text-xs font-bold text-slate-800 bg-white/90 hover:bg-white backdrop-blur-md rounded-xl border border-[#E2E8F0] transition-all shadow-sm flex items-center gap-2"
        >
          <Menu className="w-4 h-4" />
          <span>Menu</span>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isNavMenuOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {/* Route Waterfall Animated Background */}
      <div aria-hidden="true" className="absolute inset-0 z-0 overflow-hidden">
        <RouteWaterfall
          opacity={0.58}
          trackStyle="print-inks"
          vehicleLabelMode="hover-expand"
          speedMultiplier={0.5}
        />
      </div>

      {/* Offset Architectural Plate Wayfinding Card */}
      <div className="relative z-10 w-full max-w-5xl mx-auto bg-white/95 backdrop-blur-md border-2 border-slate-800 rounded-lg shadow-[10px_10px_0px_#CBD5E1] transition-all duration-300">
        <div className="w-full px-8 py-12 sm:px-16 sm:py-16 md:px-20 md:py-20 flex flex-col items-center justify-center text-center">
          <div className="flex flex-col items-center w-full gap-10">
            <header className="flex flex-col gap-2 w-full justify-center">
              <h1
                className="text-4xl sm:text-6xl md:text-7xl font-black tracking-tight leading-[1.06] text-center w-full pb-1 select-none"
                style={{
                  color: 'rgba(15, 23, 42, 0.78)',
                  textShadow:
                    '0 2px 0 rgba(255, 255, 255, 0.96), 0 -1px 2px rgba(15, 23, 42, 0.28)',
                }}
              >
                <span className="whitespace-nowrap">ETS Transit Equity</span>
                <br />
                Scorecard
              </h1>
            </header>

            {/* Two-Column Themed Action Area */}
            <div className="w-full max-w-4xl mt-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8 items-start">
                {/* Column 1: Route Equity (Deep Navy #1E3A8A) */}
                <div className="flex flex-col items-center w-full">
                  <button
                    onClick={() => handleGo('dashboard')}
                    className="w-full py-5 px-8 rounded-xl bg-[#1E3A8A] hover:bg-[#172e6e] text-white font-bold text-lg sm:text-xl shadow-sm hover:shadow-md transition-all duration-150 focus:outline-none focus:ring-4 focus:ring-[#1E3A8A]/25 active:scale-[0.99] text-center"
                  >
                    Route Equity Dashboard
                  </button>
                  <button
                    onClick={() => handleGo('scrollytelling')}
                    className="mt-3.5 text-sm sm:text-base font-semibold text-[#1E3A8A] hover:text-[#172e6e] hover:underline underline-offset-4 transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/30 rounded-md py-1 px-2 inline-flex items-center gap-1.5 group"
                  >
                    <span>Explain the Route Equity Scorecard</span>
                    <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </button>
                </div>

                {/* Column 2: Bus Stop Equity (Deep Emerald #047857) */}
                <div className="flex flex-col items-center w-full">
                  <button
                    onClick={() => handleGo('bus-stop-analysis')}
                    className="w-full py-5 px-8 rounded-xl bg-[#047857] hover:bg-[#065f46] text-white font-bold text-lg sm:text-xl shadow-sm hover:shadow-md transition-all duration-150 focus:outline-none focus:ring-4 focus:ring-[#047857]/25 active:scale-[0.99] text-center"
                  >
                    Bus Stop Equity Dashboard
                  </button>
                  <button
                    onClick={() => handleGo('bus-stop-scrollytelling')}
                    className="mt-3.5 text-sm sm:text-base font-semibold text-[#047857] hover:text-[#065f46] hover:underline underline-offset-4 transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[#047857]/30 rounded-md py-1 px-2 inline-flex items-center gap-1.5 group"
                  >
                    <span>Explain the Bus Stop Equity Dashboard</span>
                    <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
};

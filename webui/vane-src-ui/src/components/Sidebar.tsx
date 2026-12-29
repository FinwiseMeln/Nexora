'use client';

import { cn } from '@/lib/utils';
import {
  Bookmark,
  Compass,
  Menu,
  Moon,
  Newspaper,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useSelectedLayoutSegments } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { AnimatePresence } from 'framer-motion';
import Layout from './Layout';
import SettingsButton from './Settings/SettingsButton';
import SettingsDialogue from './Settings/SettingsDialogue';

const Sidebar = ({ children }: { children: React.ReactNode }) => {
  const segments = useSelectedLayoutSegments();
  const segmentsKey = segments.join('/');
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [segmentsKey]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const navLinks = [
    {
      icon: Search,
      href: '/',
      active: segments.length === 0 || segments.includes('c'),
      label: 'Главная',
    },
    {
      icon: Newspaper,
      href: '/discover',
      active: segments.includes('discover'),
      label: 'Обзор',
    },
    {
      icon: Bookmark,
      href: '/library',
      active: segments.includes('library'),
      label: 'Библиотека',
    },
  ];

  const isDark = mounted ? resolvedTheme === 'dark' : false;
  const toggleTheme = () => setTheme(isDark ? 'light' : 'dark');

  return (
    <div className="min-h-screen flex flex-col bg-vane-surface text-vane-on-surface overflow-x-clip">
      <header className="sticky top-0 z-40 w-full bg-vane-surface/95 backdrop-blur-sm border-b border-vane-outline-variant">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          {/* Left: Brand & New Search */}
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0 shrink-0">
            <a
              href="/"
              aria-label="Vane — Главная"
              className="flex items-center gap-2.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-vane-primary shrink-0"
            >
              <span className="w-8 h-8 rounded-[10px] bg-vane-primary text-vane-on-primary flex items-center justify-center shadow-sm shrink-0">
                <Compass size={19} aria-hidden="true" />
              </span>
              <span className="font-headline text-[18px] leading-6 font-semibold tracking-[-0.01em] text-vane-on-surface">
                Vane
              </span>
            </a>

            <a
              href="/"
              aria-label="Новый поиск"
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-vane-primary-tint text-vane-on-primary-tint px-2.5 sm:px-3.5 py-1.5 text-[12px] font-medium hover:bg-vane-surface-variant active:scale-95 transition-colors duration-state-change shrink-0"
            >
              <Plus size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Новый поиск</span>
            </a>
          </div>

          {/* Center: Desktop Nav Pills */}
          <nav
            aria-label="Основная навигация"
            className="hidden md:flex items-center gap-1 bg-vane-surface-container-low p-1 rounded-full border border-vane-outline-variant shrink-0"
          >
            {navLinks.map((link) => {
              const NavTag = link.href === '/' ? 'a' : Link;
              return (
                <NavTag
                  key={link.href}
                  href={link.href}
                  aria-current={link.active ? 'page' : undefined}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12px] font-medium transition-colors duration-state-change whitespace-nowrap',
                    link.active
                      ? 'bg-vane-surface-container-lowest text-vane-on-surface shadow-sm'
                      : 'text-vane-on-surface-muted hover:text-vane-on-surface hover:bg-vane-surface-container',
                  )}
                >
                  <link.icon
                    size={15}
                    aria-hidden="true"
                    className={cn(
                      link.active
                        ? 'text-vane-primary'
                        : 'text-vane-on-surface-muted',
                    )}
                  />
                  <span>{link.label}</span>
                </NavTag>
              );
            })}
          </nav>

          {/* Right: Theme Toggle, Settings, Mobile Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                isDark
                  ? 'Переключить на светлую тему'
                  : 'Переключить на тёмную тему'
              }
              title={isDark ? 'Светлая тема' : 'Тёмная тема'}
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-surface-container-low text-vane-on-surface-muted border border-vane-outline-variant hover:bg-vane-surface-container hover:text-vane-on-surface active:scale-95 transition-colors duration-state-change shrink-0"
            >
              {isDark ? (
                <Sun size={16} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>

            <div className="hidden sm:block">
              <SettingsButton />
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Закрыть меню' : 'Открыть меню'}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-menu"
              className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-surface-container-low text-vane-on-surface border border-vane-outline-variant hover:bg-vane-surface-container active:scale-95 transition-colors duration-state-change shrink-0"
            >
              {mobileMenuOpen ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Menu size={18} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Menu */}
        {mobileMenuOpen && (
          <nav
            id="mobile-nav-menu"
            aria-label="Мобильная навигация"
            className="md:hidden border-t border-vane-outline-variant bg-vane-surface-container-lowest px-4 py-3 shadow-lg"
          >
            <div className="flex flex-col gap-1">
              {navLinks.map((link) => {
                const NavTag = link.href === '/' ? 'a' : Link;
                return (
                  <NavTag
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileMenuOpen(false)}
                    aria-current={link.active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[14px] font-medium transition-colors duration-state-change',
                      link.active
                        ? 'bg-vane-primary-tint text-vane-on-primary-tint'
                        : 'text-vane-on-surface hover:bg-vane-surface-container-low',
                    )}
                  >
                    <link.icon
                      size={18}
                      aria-hidden="true"
                      className={cn(
                        link.active
                          ? 'text-vane-primary'
                          : 'text-vane-on-surface-muted',
                      )}
                    />
                    <span>{link.label}</span>
                  </NavTag>
                );
              })}

              <div className="my-1 h-px bg-vane-outline-variant" />

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setMobileSettingsOpen(true);
                }}
                className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[14px] font-medium text-vane-on-surface hover:bg-vane-surface-container-low transition-colors duration-state-change text-left"
              >
                <Settings
                  size={18}
                  aria-hidden="true"
                  className="text-vane-on-surface-muted"
                />
                <span>Настройки</span>
              </button>

              <a
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[14px] font-medium text-vane-primary hover:bg-vane-primary-tint transition-colors duration-state-change"
              >
                <Plus size={18} aria-hidden="true" />
                <span>Новый поиск</span>
              </a>
            </div>
          </nav>
        )}
      </header>

      <AnimatePresence>
        {mobileSettingsOpen && (
          <SettingsDialogue
            isOpen={mobileSettingsOpen}
            setIsOpen={setMobileSettingsOpen}
          />
        )}
      </AnimatePresence>

      <Layout>{children}</Layout>
    </div>
  );
};

export default Sidebar;

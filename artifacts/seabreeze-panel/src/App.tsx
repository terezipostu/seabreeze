import { useMotionPolicy } from '@/lib/motion-policy';
import { lazy, Suspense } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Route, Switch, Router as WouterRouter } from 'wouter';
import { AuthProvider } from '@/lib/auth';
import { DepartmentProvider } from '@/lib/department';
import { queryClient } from '@/lib/query-client';
import { SignedIn } from '@/lib/entry-pages';
import { useLang } from '@/i18n';
import { Toaster } from '@/components/ui/toaster';
import { LoginSuccessNotice } from '@/components/sb/panel-motion';
import './panel-motion.css';
import './choice-motion.css';

const Contractors = lazy(() => import('@/pages/contractors'));
const BotForm = lazy(() => import('@/pages/bot-form'));

function App() {
  useMotionPolicy();
  /*
   * A change of language re-creates everything below: no text of the previous
   * language stays on screen, and the address, the session and the chosen
   * department are where they were. What was typed into a form and not saved
   * is gone with the old screen.
   */
  const lang = useLang();
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <Switch>
          <Route path="/podratci">
            <Suspense fallback={<div className="min-h-screen bg-[#f3f7fc]" />}><Contractors /></Suspense>
          </Route>
          <Route path="/bot-form/:token">
            <Suspense fallback={<div className="min-h-[100dvh] bg-[#F3F7FC]" />}>
              <BotForm />
            </Suspense>
          </Route>
          <Route>
            <LoginSuccessNotice />
            <AuthProvider key={lang}>
              <DepartmentProvider>
                <SignedIn />
              </DepartmentProvider>
            </AuthProvider>
          </Route>
        </Switch>
      </WouterRouter>
      <Toaster />
    </QueryClientProvider>
  );
}

export default App;

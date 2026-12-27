import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Link, Navigate } from '@tanstack/react-router';
import { AppError, toAppError } from '@/core/errors';
import { Home } from '@/features/projects/Home';
import { useSession } from '@/session/session';
import { pagesFade } from '@/ui/motion';
import { isLearnView, isReportView, type LearnView, type ReportView } from '@/session/stages';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Shell } from './Shell';

const root = createRootRoute({
  component: Shell,
  errorComponent: PageProblem,
  notFoundComponent: () => (
    <>
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="mt-3 inline-block text-action underline underline-offset-4">
        Go to the overview
      </Link>
    </>
  ),
});

const project = createRoute({
  getParentRoute: () => root,
  path: '/project/$id',
  component: lazyRouteComponent(() => import('@/features/projects/ProjectShell'), 'ProjectShell'),
});
const stages = [
  createRoute({
    getParentRoute: () => project,
    path: '/items',
    component: lazyRouteComponent(() => import('@/features/items/ItemsStage'), 'ItemsStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/',
    component: function ProjectIndex() {
      const { id } = project.useParams();
      const media = useSession((s) => s.open?.project.media);
      return <Navigate to={media ? '/project/$id/items' : '/project/$id/overview'} params={{ id }} replace />;
    },
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/overview',
    component: lazyRouteComponent(() => import('@/features/overview/OverviewStage'), 'OverviewStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/data',
    component: lazyRouteComponent(() => import('@/features/data/DataStage'), 'DataStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/explore',
    component: lazyRouteComponent(() => import('@/features/explore/ExploreStage'), 'ExploreStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/investigate',
    component: lazyRouteComponent(() => import('@/features/investigate/InvestigateStage'), 'InvestigateStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/model',
    // Lets another stage open this one with a column already chosen.
    validateSearch: (search: Record<string, unknown>): { target?: string } => (typeof search['target'] === 'string' ? { target: search['target'] } : {}),
    component: lazyRouteComponent(() => import('@/features/model/ModelStage'), 'ModelStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/ask',
    component: lazyRouteComponent(() => import('@/features/ask/AskStage'), 'AskStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/time',
    component: lazyRouteComponent(() => import('@/features/time/TimeStage'), 'TimeStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/report',
    validateSearch: (search: Record<string, unknown>): { view?: ReportView } => (isReportView(search['view']) ? { view: search['view'] } : {}),
    component: lazyRouteComponent(() => import('@/features/report/ReportStage'), 'ReportStage'),
  }),
  createRoute({
    getParentRoute: () => project,
    path: '/clean',
    component: lazyRouteComponent(() => import('@/features/clean/CleanStage'), 'CleanStage'),
  }),
] as const;

const routes = [
  createRoute({ getParentRoute: () => root, path: '/', component: Home }),
  createRoute({
    getParentRoute: () => root,
    path: '/system',
    component: lazyRouteComponent(() => import('@/features/system/SystemCheck'), 'SystemCheck'),
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/datasets',
    component: lazyRouteComponent(() => import('@/features/datasets/Datasets'), 'Datasets'),
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/challenges',
    component: lazyRouteComponent(() => import('@/features/challenges/Challenges'), 'Challenges'),
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/learn',
    validateSearch: (search: Record<string, unknown>): { view?: LearnView } => (isLearnView(search['view']) ? { view: search['view'] } : {}),
    component: lazyRouteComponent(() => import('@/features/learn/Learn'), 'Learn'),
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/settings',
    component: lazyRouteComponent(() => import('@/features/settings/Settings'), 'Settings'),
  }),
  project.addChildren(stages),
] as const;

/** A page that could not be loaded, usually because the connection was lost. */
function PageProblem({ error }: { error: unknown }) {
  const unloaded = /dynamically imported module|importing a module script/i.test(String(error));
  return <ErrorNotice error={unloaded ? new AppError('connection', 'This page could not be loaded.') : toAppError(error)} onRetry={() => location.reload()} />;
}

export const router = createRouter({
  routeTree: root.addChildren(routes),
  basepath: import.meta.env.BASE_URL,
  // People who asked for less movement get plain page changes.
  defaultViewTransition: pagesFade(),
  defaultPreload: 'intent',
  defaultErrorComponent: PageProblem,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

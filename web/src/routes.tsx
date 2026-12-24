import { lazy, Suspense } from 'react';
import type { ReactNode } from 'react';
import type { RouteObject } from 'react-router-dom';
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import AppLayout from '@/layouts/AppLayout';
import { PageLoader } from '@/components/app/page-loader';
import { EmptyState } from '@/components/app/empty-state';
import { getToken } from '@/api/client';
import {
  fileDetailUrl,
  folderUrl,
  pipelineUrl,
  projectUrl,
} from '@/features/pipelines/pipelinePaths';

// 路由级 code splitting：每个页面单独 chunk，首屏只下载必要的
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage'));
const PipelineListPage = lazy(() => import('@/features/pipelines/PipelineListPage'));
const PipelineDetailPage = lazy(() => import('@/features/pipelines/PipelineDetailPage'));
const RunListPage = lazy(() => import('@/features/runs/RunListPage'));
const RunDetailPage = lazy(() => import('@/features/runs/RunDetailPage'));
const ServersPage = lazy(() => import('@/features/servers/ServersPage'));
const PluginListPage = lazy(() => import('@/features/plugins/PluginListPage'));
// v1 (2026-07, issue #204): 登录页独立路由，不挂 AppLayout（spec: 全屏背景）
const LoginPage = lazy(() => import('@/pages/LoginPage'));
// v2 (2026-12): 旧 /e2e/* 测试专用页面与旧 Playwright 用例已删除，由新的 e2e 套件覆盖。

/** 路由级 Suspense fallback（v2 2026-12：由 AntD Spin 改为统一的 PageLoader） */
function RouteFallback() {
  return (
    <div className="flex h-[60vh] w-full items-center justify-center">
      <PageLoader label="页面加载中…" />
    </div>
  );
}

const wrap = (el: ReactNode) => <Suspense fallback={<RouteFallback />}>{el}</Suspense>;

/** 未匹配路由的兜底页（避免旧/错误地址整页空白，swarm E10 发现） */
const notFoundElement = wrap(
  <div className="flex h-full items-center justify-center p-8">
    <EmptyState
      title="页面不存在"
      description="请检查链接是否正确，或从侧边栏重新进入流水线列表。"
    />
  </div>,
);

/**
 * 路由守卫（issue #204）。
 *
 * 设计决策（为什么这么写）：
 * - 仅检查 token 存在性，不在此处校验 token 有效性。
 *   token 失效由 axios 响应拦截器在 401 时统一处理（跳 /login），
 *   避免守卫内额外发 /me 请求造成首屏延迟。
 * - 用 layout route 模式（返回 <Outlet />）而非 props.children 包裹，
 *   可一次性守卫整组受保护路由，配置更聚合。
 * - redirect 携带原 pathname + search，登录后可回到原页面（spec 8.1）。
 */
function RequireAuth() {
  const location = useLocation();
  const token = getToken();
  if (!token) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${redirect}`} replace />;
  }
  return <Outlet />;
}

/**
 * AppLayout 适配器：把 children prop 模式桥接到 layout route 的 <Outlet />。
 * 保留 AppLayout 的 children 接口不变，减少对现有组件签名的扰动。
 */
function AppLayoutWithOutlet() {
  return (
    <AppLayout>
      <Outlet />
    </AppLayout>
  );
}

/**
 * v14 (2026-12，用户反馈「丰富一下路由，好歹知道 /project/xxx」):
 * 旧 /pipelines/:projectId/... 地址保留为兼容入口，统一重定向到新的显式资源路由，
 * 避免既有收藏/外部链接失效，同时让地址栏最终显示 /projects/:projectId/pipelines/... 这类可读路径。
 */
function LegacyProjectRedirect() {
  const { projectId } = useParams<{ projectId: string }>();
  return <Navigate to={projectUrl(projectId ?? null)} replace />;
}

function LegacyFolderRedirect() {
  const params = useParams<{ projectId: string; '*': string }>();
  return <Navigate to={folderUrl(params.projectId ?? null, params['*'] ?? '')} replace />;
}

function LegacyFileRedirect() {
  const params = useParams<{ projectId: string; '*': string }>();
  return <Navigate to={fileDetailUrl(params.projectId ?? null, params['*'] ?? '')} replace />;
}

function LegacyPipelineRedirect() {
  const { projectId, definitionId } = useParams<{ projectId: string; definitionId: string }>();
  return (
    <Navigate
      to={pipelineUrl(projectId ?? null, {
        id: definitionId ?? '',
        file: definitionId ?? '',
        valid: true,
      })}
      replace
    />
  );
}

/**
 * 路由定义（issue #204 重构；v2 2026-12 移除旧 e2e 路由）。
 *
 * 结构：
 * - /login 独立路由，不挂 AppLayout（全屏背景居中卡片）。
 * - AppLayout 布局路由：包裹所有应用页面，提供侧边栏 + 顶栏。
 *   - / 重定向到 /dashboard。
 *   - /dashboard 公开（guest 可读，路由白名单）。
 *   - RequireAuth 布局路由：包裹受保护路由（/pipelines /runs /servers /plugins，spec 8.1）。
 */
const routes: RouteObject[] = [
  { path: '/login', element: wrap(<LoginPage />) },
  {
    element: <AppLayoutWithOutlet />,
    children: [
      { path: '/', element: <Navigate to="/dashboard" replace /> },
      { path: '/dashboard', element: wrap(<DashboardPage />) },
      {
        element: <RequireAuth />,
        children: [
          { path: '/pipelines', element: wrap(<PipelineListPage />) },
          // v14 (2026-12，用户要求丰富路由): 显式资源段便于从 URL 直接判断层级含义
          //   /projects/:projectId                      项目目录
          //   /projects/:projectId/folders/*            文件夹目录
          //   /projects/:projectId/pipelines/:definitionId  流水线详情
          //   /projects/:projectId/files/*              无 definition_id 的非法 YAML 文件详情
          // /projects 本身回项目列表，保持与侧栏「流水线」入口一致。
          { path: '/projects', element: <Navigate to="/pipelines" replace /> },
          { path: '/projects/:projectId', element: wrap(<PipelineListPage />) },
          { path: '/projects/:projectId/folders/*', element: wrap(<PipelineListPage />) },
          { path: '/projects/:projectId/pipelines/:definitionId', element: wrap(<PipelineDetailPage />) },
          { path: '/projects/:projectId/files/*', element: wrap(<PipelineDetailPage />) },
          // 兼容 v13 旧地址：redirect 后进入上面的新地址
          { path: '/pipelines/:projectId', element: <LegacyProjectRedirect /> },
          { path: '/pipelines/:projectId/folder/*', element: <LegacyFolderRedirect /> },
          { path: '/pipelines/:projectId/_file_/*', element: <LegacyFileRedirect /> },
          { path: '/pipelines/:projectId/:definitionId', element: <LegacyPipelineRedirect /> },
          { path: '/runs', element: wrap(<RunListPage />) },
          { path: '/runs/:id', element: wrap(<RunDetailPage />) },
          { path: '/servers', element: wrap(<ServersPage />) },
          { path: '/plugins', element: wrap(<PluginListPage />) },
          { path: '*', element: notFoundElement },
        ],
      },
    ],
  },
];

export default routes;

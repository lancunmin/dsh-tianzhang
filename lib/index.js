/* 天章 · DeepSeek Harness 宿主插件入口
 * 注册六个人工可调用的天章工具（tianzhang_*），并在 Web 宿主上挂载
 * /tianzhang/ 仪表盘与 /tianzhang/api/* 路由。数据落在 ~/.dsh/storages/tianzhang/state.json。 */

import { resolveStore } from './store.js';
import { registerTools } from './tools.js';
import { mountRoutes } from './server.js';

export const name = 'tianzhang';
export const inject = ['tools'];

export function apply(ctx, config = {}) {
  const store = resolveStore(config || {});
  registerTools(ctx, store);

  ctx.inject(['webServer'], (hostCtx) => {
    hostCtx.effect(() => mountRoutes(hostCtx, store, hostCtx), 'tianzhang: http routes');
  });
}

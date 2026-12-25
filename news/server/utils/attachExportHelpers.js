/**
 * 把辅助函数挂到已导出的 Router 上。
 * 直接赋值 `router.foo = fn` 或 `module.exports.foo = fn` 时，
 * GitNexus 1.7 会把该 Router 判为已变更，并丢掉这个文件里的全部路由。
 * 这里用 defineProperty 挂同名属性，require() 调用方不用改。
 */
function attachExportHelpers(target, helpers) {
  for (const [name, value] of Object.entries(helpers)) {
    Object.defineProperty(target, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return target;
}

module.exports = { attachExportHelpers };

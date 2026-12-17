'use strict';

/** 发布链接沿用发布人的用户编号，但不继承管理员身份。 */
function withoutPublishAdmin(req, user) {
  if (!user || !req || !req.publishLink) return user;
  return {
    id: user.id,
    account: user.account,
    role: 'user',
    publishVisitor: true,
  };
}

module.exports = { withoutPublishAdmin };

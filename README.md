# Railway VLESS 节点（双区域）

Node 应用：VLESS over WebSocket + 订阅端点，部署到 Railway 两个服务（US West / Southeast Asia）。

## 端点

- `GET /` → 纯文本 `ok`（健康检查）
- `WS /ws` → VLESS over WebSocket（仅 TCP 命令）
- `GET /sub` → base64 编码订阅，含两条 `vless://` 链接（美国加利福尼亚机房 / 新加坡机房）

## 环境变量

| 变量 | 说明 | 缺省值 |
|---|---|---|
| `PORT` | 监听端口（Railway 自动注入） | `8080` |
| `UUID` | VLESS 用户 UUID | `e85045a9-0ee7-4467-b441-e9d4b674a19d`（代码内固定值） |
| `DOMAIN_US` | 美国服务公开域名（不带 https://） | `us-placeholder.up.railway.app`（占位） |
| `DOMAIN_SG` | 新加坡服务公开域名（不带 https://） | `sg-placeholder.up.railway.app`（占位） |

两个服务用同一个仓库、同一份代码，区别只在部署区域。`/sub` 在任一服务上访问都返回两条节点，所以两个服务都要设置 `DOMAIN_US` 和 `DOMAIN_SG`（填两个服务的真实公开域名）。

## 部署步骤（Railway）

1. 代码推到 GitHub 公开仓库。
2. Railway 用 GitHub 登录（不绑卡，用试用额度）。
3. New Project → Deploy from GitHub repo，选本仓库，区域选 **US West**；生成公开域名，目标端口填 Railway 注入的 `PORT`（应用监听 `process.env.PORT || 8080`）。
4. 同一项目再加一个服务（或新项目），同一仓库，区域选 **Southeast Asia**；生成公开域名。
5. 两个服务都设置环境变量 `DOMAIN_US`、`DOMAIN_SG` 为两个真实域名；`UUID` 可不设（用代码内固定值），如改 UUID 两个服务必须一致。
6. 等自动重新部署完成，验收：
   - `https://<域名>/` 返回 `ok`
   - `https://<任一域名>/sub` base64 解码得到两条链接
   - 客户端导入订阅，分别连两个节点测出口 IP/城市

## 订阅链接格式

```
vless://UUID@域名:443?encryption=none&security=tls&type=ws&host=域名&path=%2Fws#备注
```

TLS 由 Railway 边缘终止，应用本身只处理明文 HTTP/WebSocket。

## 本地运行与测试

```bash
npm install
npm start                 # 默认 8080
curl http://127.0.0.1:8080/
curl http://127.0.0.1:8080/sub | base64 -d
node test/vless-client-test.js   # 经 /ws 隧道请求 example.com:80 并校验响应
```

## 说明

- 唯一依赖 `ws`。选它而不是手写 WebSocket 帧解析：分片、掩码、ping/pong 由成熟库处理，Railway 构建时 `npm install` 拉一个小包即可，可靠性优先。
- 不支持 VLESS UDP 命令（0x02），收到直接断开；常规 TCP 代理不受影响。

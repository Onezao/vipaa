# Vipaa Database Schema (`vipaa.`)

本目录存放 Vipaa 的 PostgreSQL 物理表结构与版本化迁移脚本。

## 规范红线

1. **单 Schema 显式前缀**：所有表、索引、约束必须显式位于 `vipaa.` Schema 下（`CREATE SCHEMA IF NOT EXISTS vipaa;`）。
2. **12 位短 ID**：业务表主键统一使用 `VARCHAR(12)`（由 `@topeetop/shared-core` 的 `generateShortUuid()` 生成），严禁 `SERIAL` / 36 位 UUID。
3. **幂等迁移**：迁移文件按 `migration_v001.sql`、`migration_v002.sql` 递增命名，必须支持重复执行不报错。
4. **账号底座复用**：严禁在本 Schema 内自建 `accounts` / 密码表，统一通过 `account_id VARCHAR(12)` 关联 `@topeetop/auth-core`。

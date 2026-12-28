/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export interface SystemConfigRow {
  config_key: string;
  config_value: unknown;
  updated_by: string | null;
  updated_at: Date;
}

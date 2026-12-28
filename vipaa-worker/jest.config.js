/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^cookie$': '<rootDir>/tests/mocks/cookie.ts',
  },
};

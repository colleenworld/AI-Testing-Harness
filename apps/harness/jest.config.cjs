module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: [ '<rootDir>/src/test/**/*.test.js' ],
  clearMocks: true,
  modulePathIgnorePatterns: [ '<rootDir>/dist/' ]
}

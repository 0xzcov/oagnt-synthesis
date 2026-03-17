module.exports = {
  apps: [{
    name: 'oagent-twitter',
    script: 'dist/index.js',
    cwd: '/root/twitter-agent',
    env: {
      NODE_ENV: 'production',
    },
    max_memory_restart: '256M',
    restart_delay: 5000,
    max_restarts: 10,
  }]
};

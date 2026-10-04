const { createStore } = require('./services/store')
const products = require('./data/products')
const { createRemoteStore } = require('./services/remote')
const config = require('./config')
App({
  onLaunch() {
    this.mode = config.apiBaseUrl ? 'server' : 'local'
    if (config.apiBaseUrl) {
      this.store = createRemoteStore(wx, config.apiBaseUrl)
      return
    }
    this.store = createStore(
      {
        read: () => wx.getStorageSync('scp-demo-v1') || null,
        write: state => wx.setStorageSync('scp-demo-v1', state),
      },
      products
    )
  },
})

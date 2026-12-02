import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { LibraryRoot } from './library'
import Shell from './Shell'
import { applyTheme } from './core/theme'
import { keys, storagePrefix } from './core/storage'
import { workspace } from './store'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/600.css'
import '@fontsource/ibm-plex-mono/600.css'
import './styles/base.css'
import './styles/layout.css'
import './styles/results.css'

applyTheme()
// 其他标签页修样或签发后刷新当前页数据，让复核员看到最新样单状态。
window.addEventListener('storage', event => {
  if (event.key !== null && !event.key.startsWith(storagePrefix)) return
  if (event.key === keys.role) return
  workspace.sync()
})
createRoot(document.getElementById('app')!).render(
  <LibraryRoot><BrowserRouter><Shell /></BrowserRouter></LibraryRoot>
)


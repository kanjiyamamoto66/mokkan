import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { IPC, type AppState, type MokkanApi } from '../shared/api'

// 画面から使える操作。ファイルには直接触らせず、裏方に頼む
const api: MokkanApi = {
  getState: () => ipcRenderer.invoke(IPC.getState),
  onStateChange: (listener) => {
    const handler = (_: Electron.IpcRendererEvent, state: AppState): void => listener(state)
    ipcRenderer.on(IPC.stateChanged, handler)
    return () => ipcRenderer.removeListener(IPC.stateChanged, handler)
  },
  chooseFolder: () => ipcRenderer.invoke(IPC.chooseFolder),
  initFolder: (folder) => ipcRenderer.invoke(IPC.initFolder, folder),
  reopenFolder: (folder) => ipcRenderer.invoke(IPC.reopenFolder, folder),
  addTeamFolder: () => ipcRenderer.invoke(IPC.addTeamFolder),
  removeTeamFolder: (folder) => ipcRenderer.invoke(IPC.removeTeamFolder, folder),
  setFolderLook: (folder, look) => ipcRenderer.invoke(IPC.setFolderLook, folder, look),
  setFolderUserName: (folder, userName) =>
    ipcRenderer.invoke(IPC.setFolderUserName, folder, userName),
  createTicket: (tags, template, folder) =>
    ipcRenderer.invoke(IPC.createTicket, tags ?? [], template ?? null, folder),
  createNote: (request, folder) => ipcRenderer.invoke(IPC.createNote, request ?? {}, folder),
  listTemplates: (folder) => ipcRenderer.invoke(IPC.listTemplates, folder),
  getTemplateChoice: (kind) => ipcRenderer.invoke(IPC.getTemplateChoice, kind),
  setTemplateChoice: (kind, name) => ipcRenderer.invoke(IPC.setTemplateChoice, kind, name),
  getAiService: () => ipcRenderer.invoke(IPC.getAiService),
  setAiService: (service) => ipcRenderer.invoke(IPC.setAiService, service),
  createNoteFolder: (parent, name, folder) =>
    ipcRenderer.invoke(IPC.createNoteFolder, parent, name, folder),
  moveNote: (fileName, folder) => ipcRenderer.invoke(IPC.moveNote, fileName, folder),
  createTicketFromNote: (noteFileName, noteBase, title, options) =>
    ipcRenderer.invoke(IPC.createTicketFromNote, noteFileName, noteBase, title, options ?? {}),
  checkRuleFiles: (folder) => ipcRenderer.invoke(IPC.checkRuleFiles, folder),
  updateRuleFiles: (names, folder) => ipcRenderer.invoke(IPC.updateRuleFiles, names, folder),
  createNextRepeat: (fileName) => ipcRenderer.invoke(IPC.createNextRepeat, fileName),
  completeTicket: (fileName) => ipcRenderer.invoke(IPC.completeTicket, fileName),
  readDay: (date) => ipcRenderer.invoke(IPC.readDay, date),
  updateDay: (date, base, edit) => ipcRenderer.invoke(IPC.updateDay, date, base, edit),
  getWorkHours: () => ipcRenderer.invoke(IPC.getWorkHours),
  setWorkHours: (hours) => ipcRenderer.invoke(IPC.setWorkHours, hours),
  readTicket: (fileName) => ipcRenderer.invoke(IPC.readTicket, fileName),
  saveTicket: (fileName, baseText, newText, force) =>
    ipcRenderer.invoke(IPC.saveTicket, fileName, baseText, newText, force === true),
  discardIfEmpty: (fileName) => ipcRenderer.invoke(IPC.discardIfEmpty, fileName),
  archiveTicket: (fileName) => ipcRenderer.invoke(IPC.archiveTicket, fileName),
  restoreTicket: (fileName) => ipcRenderer.invoke(IPC.restoreTicket, fileName),
  archiveDoneBefore: (cutoff, folders) =>
    ipcRenderer.invoke(IPC.archiveDoneBefore, cutoff, folders),
  deleteTicket: (fileName) => ipcRenderer.invoke(IPC.deleteTicket, fileName),
  openExternal: (fileName) => ipcRenderer.invoke(IPC.openExternal, fileName),
  openNoteFile: (key) => ipcRenderer.invoke(IPC.openNoteFile, key),
  revealNoteFile: (key) => ipcRenderer.invoke(IPC.revealNoteFile, key),
  readNoteFile: (key) => ipcRenderer.invoke(IPC.readNoteFile, key),
  revealFolder: (folder) => ipcRenderer.invoke(IPC.revealFolder, folder),
  getListSort: () => ipcRenderer.invoke(IPC.getListSort),
  setListSort: (sort) => ipcRenderer.invoke(IPC.setListSort, sort),
  getListFilter: () => ipcRenderer.invoke(IPC.getListFilter),
  setListFilter: (filter) => ipcRenderer.invoke(IPC.setListFilter, filter),
  copyHelpPrompt: (id) => ipcRenderer.invoke(IPC.copyHelpPrompt, id),
  copyTasksDir: (folder) => ipcRenderer.invoke(IPC.copyTasksDir, folder),
  getPaneWidths: () => ipcRenderer.invoke(IPC.getPaneWidths),
  setPaneWidth: (view, width) => ipcRenderer.invoke(IPC.setPaneWidth, view, width),
  getUserName: () => ipcRenderer.invoke(IPC.getUserName),
  setUserName: (userName) => ipcRenderer.invoke(IPC.setUserName, userName),
  setTagColor: (tag, hue) => ipcRenderer.invoke(IPC.setTagColor, tag, hue),
  getOnboarding: () => ipcRenderer.invoke(IPC.getOnboarding),
  dismissOnboarding: () => ipcRenderer.invoke(IPC.dismissOnboarding),
  search: (query, options) => ipcRenderer.invoke(IPC.search, query, options),
  lint: (folder) => ipcRenderer.invoke(IPC.lint, folder),
  backlinks: (fileName) => ipcRenderer.invoke(IPC.backlinks, fileName),
  fixLink: (fileName, href) => ipcRenderer.invoke(IPC.fixLink, fileName, href),
  copyLintReport: (folder) => ipcRenderer.invoke(IPC.copyLintReport, folder),
  copyNotePrompt: (noteFileName) => ipcRenderer.invoke(IPC.copyNotePrompt, noteFileName)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}

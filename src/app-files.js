// The application host's files in a page (app-host.md, File dialogs and File drop): there are no paths, so a chosen file
// is its name and its bytes. The File System Access API's pickers where the browser has them; else a file input, and a
// download for a save.
//
//   a file    { name, folder: false, bytes() }       and write(bytes) when chosen to save to
//   a folder  { name, folder: true, files() }        the files in it, its folders' too, each named by its path within
//
// bytes() and files() answer a promise of what is there, or null; write(bytes) one of whether it was written. Each says
// why it failed through `fail`.
import { isObject, isText } from './app-values.js'

const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0
const attempt = (fail, work, otherwise) => work().catch(error => (fail(error), otherwise))

/** A file read from what `blob()` answers: a Blob, now or later. */
const fileOf = (name, blob, fail) => ({
  name,
  folder: false,
  bytes: () => attempt(fail, async () => new Uint8Array(await (await blob()).arrayBuffer()), null)
})
/** A folder whose files `list()` answers, in no particular order. */
const folderOf = (name, list, fail) => ({
  name,
  folder: true,
  files: () => attempt(fail, async () => (await list()).sort(byName), null)
})
// (what a save takes: an ArrayBuffer or a view of one)
const writable = (name, write, fail) => bytes => attempt(fail, async () => {
  if (!(bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes))) throw new Error(`${name}: what is written is bytes`)
  await write(bytes)
  return true
}, false)

// --- the File System Access API's handles --------------------------------------------------------------------------------

async function handleFiles (directory, prefix, fail) {
  const files = []
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind === 'directory') files.push(...await handleFiles(handle, `${prefix}${name}/`, fail))
    else files.push(fileOf(prefix + name, () => handle.getFile(), fail))
  }
  return files
}

function saveHandle (handle, fail) {
  const write = async bytes => {
    const stream = await handle.createWritable()
    try {
      await stream.write(bytes)
    } catch (error) {
      await stream.abort()
      throw error
    }
    await stream.close()
  }
  return { ...fileOf(handle.name, () => handle.getFile(), fail), write: writable(handle.name, write, fail) }
}

// --- without them ---------------------------------------------------------------------------------------------------------

// a folder input's files, each with its path from the folder chosen: one folder of them
function inputFolder (files, fail) {
  if (!files.length) return []   // (an empty folder: the input says nothing of it)
  const name = files[0].webkitRelativePath.split('/')[0]
  return [folderOf(name, async () => files.map(file => fileOf(file.webkitRelativePath.slice(name.length + 1), () => file, fail)), fail)]
}

// where there is no picker to save with: the bytes are downloaded, wherever the browser puts downloads
function downloadTarget (page, name, fail) {
  const write = async bytes => {
    const link = page.document.createElement('a'), address = page.URL.createObjectURL(new page.Blob([bytes]))
    Object.assign(link, { href: address, download: name })
    page.document.body.append(link)
    link.click()
    link.remove()
    page.setTimeout(() => page.URL.revokeObjectURL(address), DOWNLOAD_MS)
  }
  return {
    name,
    folder: false,
    bytes: async () => (fail(`${name}: a download cannot be read`), null),
    write: writable(name, write, fail)
  }
}
// (how long a download's address is kept for the browser to read it)
const DOWNLOAD_MS = 60000

// --- the dialogs ----------------------------------------------------------------------------------------------------------

// the filters' extensions, each with its dot; thrown when a filter is not one
function filtersOf (filters = []) {
  const good = filter => isObject(filter) && isText(filter.label) && Array.isArray(filter.extensions) && filter.extensions.length > 0 && filter.extensions.every(isText)
  if (!Array.isArray(filters) || !filters.every(good)) throw new Error('a filter is a label and a list of file name extensions')
  return filters.map(({ label, extensions }) => ({ label, extensions: extensions.map(extension => `.${extension.replace(/^\./, '')}`) }))
}
const pickerTypes = filters => filters.length
  ? filters.map(({ label, extensions }) => ({ description: label, accept: { 'application/octet-stream': extensions } }))
  : undefined

/** The file dialogs of a page (`page`: its global object; none without one). */
export class FileDialogs {
  #page
  #fail
  #dismiss = null   // (the input dialog still unanswered)

  constructor (page, fail) {
    this.#page = page
    this.#fail = fail
  }

  /** The files chosen, [] when cancelled; thrown when there is no dialog to show. */
  async open ({ filters, many = false, folders = false } = {}) {
    const page = this.#shown(), types = filtersOf(filters)
    if (folders && page.showDirectoryPicker) {
      return this.#picked(async () => {
        const folder = await page.showDirectoryPicker()
        return [folderOf(folder.name, () => handleFiles(folder, '', this.#fail), this.#fail)]
      })
    }
    if (!folders && page.showOpenFilePicker) {
      return this.#picked(async () => {
        const handles = await page.showOpenFilePicker({ multiple: !!many, types: pickerTypes(types) })
        return handles.map(handle => fileOf(handle.name, () => handle.getFile(), this.#fail))
      })
    }
    return this.#input({ many, folders, accept: types.flatMap(type => type.extensions).join(',') })
  }

  /** Where to save, [] when cancelled; thrown when there is no dialog to show. */
  async save ({ filters, suggestedName } = {}) {
    const page = this.#shown(), types = filtersOf(filters)
    if (!isText(suggestedName) || !suggestedName) throw new Error('a save dialog takes a suggested name')
    if (!page.showSaveFilePicker) return [downloadTarget(page, suggestedName, this.#fail)]
    return this.#picked(async () => [saveHandle(await page.showSaveFilePicker({ suggestedName, types: pickerTypes(types) }), this.#fail)])
  }

  /** An input's dialog still unanswered answers that nothing was chosen. */
  dismiss () { this.#dismiss?.() }

  #shown () {
    if (!this.#page.document) throw new Error('a file dialog needs a page')
    return this.#page
  }

  async #picked (pick) {
    try {
      return await pick()
    } catch (error) {
      if (error.name === 'AbortError') return []   // (cancelled)
      throw error
    }
  }

  #input ({ many, folders, accept }) {
    const page = this.#page
    // (the browser ignores an input's click without one, and says nothing: the answer would never come)
    if (page.navigator.userActivation && !page.navigator.userActivation.isActive) throw new Error("a file dialog opens from a person's input")
    this.dismiss()
    const input = page.document.createElement('input')
    Object.assign(input, { type: 'file', multiple: !!many, webkitdirectory: !!folders, accept: folders ? '' : accept, hidden: true })
    return new Promise(resolve => {
      const answer = files => {
        this.#dismiss = null
        input.remove()
        resolve(files)
      }
      this.#dismiss = () => answer([])
      input.addEventListener('cancel', () => answer([]))
      input.addEventListener('change', () => {
        const files = [...input.files]
        answer(folders ? inputFolder(files, this.#fail) : files.map(file => fileOf(file.name, () => file, this.#fail)))
      })
      page.document.body.append(input)
      input.click()
    })
  }
}

// --- files dropped --------------------------------------------------------------------------------------------------------

// a dropped folder's entry, walked: its files, named by their paths within the folder first walked
async function entryFiles (directory, prefix, fail) {
  const reader = directory.createReader(), files = []
  for (;;) {   // (a batch at a time, until an empty one)
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
    if (!batch.length) return files
    for (const entry of batch) {
      if (entry.isDirectory) files.push(...await entryFiles(entry, `${prefix}${entry.name}/`, fail))
      else files.push(fileOf(prefix + entry.name, () => new Promise((resolve, reject) => entry.file(resolve, reject)), fail))
    }
  }
}

// (asked while the drop event runs: its items are empty afterwards)
function dropped (item, fail) {
  const entry = item.webkitGetAsEntry?.()
  if (entry?.isDirectory) return folderOf(entry.name, () => entryFiles(entry, '', fail), fail)
  const file = item.getAsFile()
  return file && fileOf(file.name, () => file, fail)
}

/**
 * Files dragged from outside the page over `element`, told to `window`: window.hover(over) as they come and go, and
 * window.drop(files) when dropped there; window.takesDrops() says whether anyone would be told of a drop. The browser's
 * own answer to a file dropped (opening it in place of the page) is never left to happen.
 */
export function listenForDrops (element, window, fail) {
  let over = false
  const carriesFiles = event => !!event.dataTransfer?.types.includes('Files')
  const hover = now => {
    if (now === over) return
    over = now
    window.hover(now)
  }
  const dragged = event => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = window.takesDrops() ? 'copy' : 'none'
    hover(true)
  }
  element.addEventListener('dragenter', dragged)
  element.addEventListener('dragover', dragged)
  element.addEventListener('dragleave', event => { if (!element.contains(event.relatedTarget)) hover(false) })
  element.addEventListener('drop', event => {
    if (!carriesFiles(event)) return
    event.preventDefault()
    const files = [...event.dataTransfer.items].filter(item => item.kind === 'file').map(item => dropped(item, fail)).filter(Boolean)
    hover(false)
    window.drop(files)
  })
}

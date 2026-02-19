import { openDB, type DBSchema } from 'idb'
import type { Frame, NewProjectInput, Project } from './types'

type StoreState = {
  projects: Project[]
  selectedProjectId: string | null
}

interface StopMotionDB extends DBSchema {
  projects: {
    key: string
    value: Project
  }
  frames: {
    key: string
    value: Frame
    indexes: {
      byProject: string
      byProjectAndOrder: [string, number]
    }
  }
  appState: {
    key: 'state'
    value: StoreState
  }
}

const DB_NAME = 'stopmotion-db'
const DB_VERSION = 1

const dbPromise = openDB<StopMotionDB>(DB_NAME, DB_VERSION, {
  upgrade(db) {
    if (!db.objectStoreNames.contains('projects')) {
      db.createObjectStore('projects', { keyPath: 'id' })
    }
    if (!db.objectStoreNames.contains('frames')) {
      const frameStore = db.createObjectStore('frames', { keyPath: 'id' })
      frameStore.createIndex('byProject', 'projectId')
      frameStore.createIndex('byProjectAndOrder', ['projectId', 'order'])
    }
    if (!db.objectStoreNames.contains('appState')) {
      db.createObjectStore('appState')
    }
  },
})

const makeId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export const loadState = async (): Promise<StoreState> => {
  const db = await dbPromise
  const state = await db.get('appState', 'state')
  if (state) {
    return state
  }

  const projects = await db.getAll('projects')
  projects.sort((a, b) => b.updatedAt - a.updatedAt)

  return {
    projects,
    selectedProjectId: projects[0]?.id ?? null,
  }
}

export const persistState = async (state: StoreState): Promise<void> => {
  const db = await dbPromise
  await db.put('appState', state, 'state')
}

export const createProject = async ({ name }: NewProjectInput): Promise<Project> => {
  const db = await dbPromise
  const now = Date.now()
  const project: Project = {
    id: makeId(),
    name: name.trim() || 'Untitled Project',
    createdAt: now,
    updatedAt: now,
    fps: 12,
    onionOpacity: 40,
    ghostEnabled: true,
    gridEnabled: false,
    nextFrameOrder: 0,
    width: null,
    height: null,
  }

  await db.put('projects', project)
  return project
}

export const updateProject = async (project: Project): Promise<void> => {
  const db = await dbPromise
  await db.put('projects', { ...project, updatedAt: Date.now() })
}

export const getProjectFrames = async (projectId: string): Promise<Frame[]> => {
  const db = await dbPromise
  const frames = await db.getAllFromIndex('frames', 'byProject', projectId)
  frames.sort((a, b) => a.order - b.order)
  return frames
}

type AddFrameInput = {
  projectId: string
  blob: Blob
  width: number
  height: number
}

export const addFrame = async ({ projectId, blob, width, height }: AddFrameInput): Promise<Frame> => {
  const db = await dbPromise
  const tx = db.transaction(['projects', 'frames'], 'readwrite')
  const projectStore = tx.objectStore('projects')
  const frameStore = tx.objectStore('frames')
  const project = await projectStore.get(projectId)

  if (!project) {
    throw new Error('Project not found')
  }

  const frame: Frame = {
    id: makeId(),
    projectId,
    order: project.nextFrameOrder,
    createdAt: Date.now(),
    blob,
  }

  project.nextFrameOrder += 1
  project.updatedAt = Date.now()
  if (!project.width || !project.height) {
    project.width = width
    project.height = height
  }

  await frameStore.put(frame)
  await projectStore.put(project)
  await tx.done

  return frame
}

export const deleteFrame = async (frameId: string): Promise<void> => {
  const db = await dbPromise
  await db.delete('frames', frameId)
}

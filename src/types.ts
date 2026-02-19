export type Project = {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  fps: number
  onionOpacity: number
  ghostEnabled: boolean
  gridEnabled: boolean
  nextFrameOrder: number
  width: number | null
  height: number | null
}

export type Frame = {
  id: string
  projectId: string
  order: number
  createdAt: number
  blob: Blob
}

export type NewProjectInput = {
  name: string
}

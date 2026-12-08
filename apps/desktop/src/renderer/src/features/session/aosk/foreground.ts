import { createContext, useContext } from 'react'

export const ForegroundSession = createContext(true)
export const useForegroundSession = () => useContext(ForegroundSession)

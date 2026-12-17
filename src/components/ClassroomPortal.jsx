import { useState, useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  getStoredAuth,
  saveAuth,
  clearAuth,
  requestGoogleAccessToken,
  signOutGoogle,
} from '../services/googleAuth'
import {
  determineRole,
  isTeacherEmail,
  listTeacherCourses,
  listStudentCourses,
  fetchCourseWorkWithSubmissions,
  calculateStudentAnalytics,
  listCourseAnnouncements,
  verifyParentSecurityPin,
  extractStudentAndSubjectFromClassroom,
  MOCK_20_CLASSROOMS,
  MOCK_ASSIGNMENTS,
} from '../services/classroomApi'
import { authApi, getStoredSessionToken } from '../services/jivanautApi'
import ParentDashboard from './ParentDashboard'
import AssignmentModal from './AssignmentModal'
import SessionAnnouncementGenerator from './SessionAnnouncementGenerator'
import QuestionBankList from '../features/questionBank/components/QuestionBankList'
import StudentQuizList from '../features/questionBank/components/StudentQuizList'
import QuizRunner from '../features/questionBank/components/QuizRunner'

const MATH_PARTNER_URL = 'https://www.nxtsteptutoring.com/'

function ClassroomPortal() {
  const [auth, setAuth] = useState(() => getStoredAuth())

  // True account role: strictly 'teacher' ONLY if email is in KNOWN_TEACHERS allow policy
  const isTeacher = Boolean(
    auth &&
      (auth.isMock || auth.isDevAuth
        ? auth.accountRole === 'teacher' || auth.role === 'teacher'
        : isTeacherEmail(auth.user?.email))
  )

  // Parent role: strictly true if auth was established as parent (via PIN) or preview parent
  const isParent = Boolean(
    auth && (auth.accountRole === 'parent' || auth.role === 'parent')
  )

  const [role, setRole] = useState(() => {
    const stored = getStoredAuth()
    if (!stored) return 'student'
    if (stored.accountRole === 'parent' || stored.role === 'parent') {
      return 'parent'
    }
    if (isTeacherEmail(stored.user?.email) || stored.accountRole === 'teacher') {
      return stored.role || 'teacher'
    }
    return stored.role || 'student'
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [courses, setCourses] = useState([])
  const [selectedCourse, setSelectedCourse] = useState(null)
  const [courseWork, setCourseWork] = useState([])
  const [announcements, setAnnouncements] = useState([])
  const [loadingCourseWork, setLoadingCourseWork] = useState(false)
  const [courseWorkError, setCourseWorkError] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [activeTab, setActiveTab] = useState(() => {
    const stored = getStoredAuth()
    if (stored?.accountRole === 'parent' || stored?.role === 'parent') {
      return 'parent'
    }
    return 'courses'
  })
  const [gradeFilter] = useState('all')
  const [selectedAssignment, setSelectedAssignment] = useState(null)
  // Aggregated coursework across ALL enrolled courses (for student view)
  const [allCourseWork, setAllCourseWork] = useState({}) // { courseId: { courseName, items: [] } }
  const [allCourseWorkLoading, setAllCourseWorkLoading] = useState(false)
  const [allCourseWorkError, setAllCourseWorkError] = useState('')
  const [previewBankId, setPreviewBankId] = useState(null)
  const [quizViewOptions, setQuizViewOptions] = useState(null)

  // When previewBankId is open, lock scroll and add modal/quiz open classes to body to hide sidebar
  useEffect(() => {
    if (previewBankId) {
      document.body.classList.add('modal-open', 'quiz-open')
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.classList.remove('modal-open', 'quiz-open')
        document.body.style.overflow = 'unset'
      }
    }
  }, [previewBankId])

  // Pre-OAuth 4-Digit Parent PIN Verification Modal states
  const [showPinModal, setShowPinModal] = useState(false)
  const [pinInput, setPinInput] = useState('')
  const [pinError, setPinError] = useState('')
  const [directStudentEmail, setDirectStudentEmail] = useState('subarshan195@gmail.com')

  // Escape key closes PIN modal
  useEffect(() => {
    if (!showPinModal) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowPinModal(false)
        setPinError('')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showPinModal])

  const hasClientId = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID)

  // LAYER 1 SECURITY ENFORCEMENT:
  // - Parents are locked to 'parent' tab (zero access to student workspace)
  // - Students are locked out of 'parent' tab (cannot view private educator remarks or report cards)
  useEffect(() => {
    if (role === 'parent' && activeTab !== 'parent') {
      setActiveTab('parent')
    }
    if (role === 'student' && activeTab === 'parent') {
      setActiveTab('courses')
    }
  }, [role, activeTab])

  // Ensure Jivanaut backend session token is synchronized if user is signed in
  useEffect(() => {
    if (auth?.user?.email) {
      const token = getStoredSessionToken()
      if (!token) {
        const syncRole =
          isTeacher && role === 'teacher' ? 'TEACHER' : role === 'parent' ? 'PARENT' : 'STUDENT'
        const performSync = async () => {
          if (auth.accessToken && !auth.isMock && !auth.isDevAuth) {
            try {
              await authApi.googleLogin(auth.accessToken, syncRole)
              return
            } catch (googleSyncErr) {
              console.warn('Google session sync note, proceeding to devLogin fallback:', googleSyncErr)
            }
          }
          await authApi.devLogin({
            email: auth.user.email,
            role: syncRole,
            name: auth.user.name || 'User',
          })
        }
        performSync().catch((e) => console.warn('Background session sync note:', e))
      }
    }
  }, [auth, isTeacher, role])

  // Load courses when auth or role changes
  useEffect(() => {
    if (!auth) {
      setCourses([])
      setSelectedCourse(null)
      return
    }

    if (auth.isMock || auth.isDevAuth) {
      if (role === 'parent' || isParent) {
        setCourses([MOCK_20_CLASSROOMS[1]])
        setSelectedCourse(MOCK_20_CLASSROOMS[1])
        setCourseWork(MOCK_ASSIGNMENTS)
        setActiveTab('parent')
      } else if (isTeacher && role === 'teacher') {
        setCourses(MOCK_20_CLASSROOMS)
        setSelectedCourse(MOCK_20_CLASSROOMS[0])
        setCourseWork(MOCK_ASSIGNMENTS)
      } else {
        setCourses(MOCK_20_CLASSROOMS)
        setSelectedCourse(MOCK_20_CLASSROOMS[0])
        setCourseWork(MOCK_ASSIGNMENTS)
      }
      return
    }


    // Real API fetch
    async function fetchRealClassroomData() {
      setLoading(true)
      setError('')
      try {
        let currentAuth = auth
        let userEmail = currentAuth.user?.email || ''

        // Fallback: fetch profile from Classroom if email is missing or generic
        if (!userEmail || userEmail === 'Google Classroom Account') {
          try {
            const upRes = await fetch('https://classroom.googleapis.com/v1/userProfiles/me', {
              headers: { Authorization: `Bearer ${currentAuth.accessToken}` },
            })
            if (upRes.ok) {
              const up = await upRes.json()
              if (up.emailAddress) {
                userEmail = up.emailAddress
                currentAuth = {
                  ...currentAuth,
                  user: {
                    ...currentAuth.user,
                    email: up.emailAddress,
                    name: up.name?.fullName || currentAuth.user?.name,
                    picture: up.photoUrl || currentAuth.user?.picture,
                  },
                }
                setAuth(currentAuth)
                saveAuth(currentAuth)
              }
            }
          } catch (pErr) {
            console.warn('Classroom profile sync note:', pErr)
          }
        }

        // Determine userRole:
        // 1. If user connected as Parent (verified via 4-digit PIN): role is strictly 'parent'
        // 2. If user is a verified teacher email or teacher account: role is 'teacher'
        // 3. Otherwise: role is 'student'
        let userRole = 'student'
        if (currentAuth.accountRole === 'parent' || currentAuth.role === 'parent') {
          userRole = 'parent'
        } else if (isTeacherEmail(userEmail) || currentAuth.accountRole === 'teacher') {
          userRole = role === 'student' ? 'student' : 'teacher'
        } else {
          userRole = 'student'
        }

        if (userRole === 'parent') {
          if (role !== 'parent') {
            setRole('parent')
          }
          setActiveTab((prev) => (prev !== 'parent' ? 'parent' : prev))
          if (currentAuth.accountRole !== 'parent' || currentAuth.role !== 'parent') {
            const updated = { ...currentAuth, role: 'parent', accountRole: 'parent' }
            setAuth(updated)
            saveAuth(updated)
          }
        } else if (userRole === 'teacher') {
          if (role !== userRole) {
            setRole(userRole)
          }
          if (currentAuth.accountRole !== 'teacher') {
            const updated = { ...currentAuth, role: userRole, accountRole: 'teacher' }
            setAuth(updated)
            saveAuth(updated)
          }
        } else {
          // Strictly lock student accounts to student role
          userRole = 'student'
          if (role !== 'student') {
            setRole('student')
          }
          setActiveTab((prev) => (prev === 'parent' ? 'courses' : prev))
          if (currentAuth.accountRole !== 'student' || currentAuth.role !== 'student') {
            const updated = { ...currentAuth, role: 'student', accountRole: 'student' }
            setAuth(updated)
            saveAuth(updated)
          }
        }

        if (userRole === 'teacher') {
          const list = await listTeacherCourses(currentAuth.accessToken)
          setCourses(list)
          if (list.length > 0) setSelectedCourse((prev) => prev || list[0])
        } else {
          const list = await listStudentCourses(currentAuth.accessToken)
          setCourses(list)
          if (list.length > 0) setSelectedCourse((prev) => prev || list[0])
        }
      } catch (err) {
        console.error('Failed to load courses from Google Classroom:', err)
        const isScopeErr =
          err.status === 403 ||
          err.message?.toLowerCase().includes('insufficient') ||
          err.message?.toLowerCase().includes('scope') ||
          err.message?.toLowerCase().includes('permission')

        if (isScopeErr) {
          clearAuth()
          setAuth(null)
          setError(
            'Google Classroom permissions updated. Please sign in again to grant permission to view classrooms, coursework, and marks.'
          )
        } else {
          setError(err.message || 'Failed to fetch classrooms from Google.')
        }
      } finally {
        setLoading(false)
      }
    }

    fetchRealClassroomData()
  }, [auth, role, isTeacher, isParent])

  // Fetch coursework and announcements when selectedCourse changes in live mode
  useEffect(() => {
    if (!selectedCourse || !auth) return

    if (auth.isMock) {
      setCourseWork(MOCK_ASSIGNMENTS)
      setAnnouncements([])
      return
    }

    let isMounted = true
    async function loadCourseWork() {
      setLoadingCourseWork(true)
      setCourseWorkError('')
      try {
        const [cwRes, annsRes] = await Promise.allSettled([
          fetchCourseWorkWithSubmissions(selectedCourse.id, auth.accessToken),
          listCourseAnnouncements(selectedCourse.id, auth.accessToken),
        ])
        if (isMounted) {
          if (cwRes.status === 'fulfilled') {
            setCourseWork(cwRes.value)
          } else {
            throw cwRes.reason
          }
          if (annsRes.status === 'fulfilled') {
            setAnnouncements(annsRes.value || [])
          } else {
            setAnnouncements([])
          }
        }
      } catch (err) {
        console.error('Could not fetch coursework for selected course:', err)
        if (isMounted) {
          const isScopeErr =
            err.message?.toLowerCase().includes('permission') ||
            err.message?.toLowerCase().includes('scope') ||
            err.status === 403
          setCourseWorkError(
            isScopeErr
              ? 'Google Classroom permissions for coursework and submissions are required. Please click "Grant Classroom Permissions" below.'
              : err.message || 'Failed to load coursework from Google Classroom.'
          )
        }
      } finally {
        if (isMounted) {
          setLoadingCourseWork(false)
        }
      }
    }

    loadCourseWork()
    return () => {
      isMounted = false
    }
  }, [selectedCourse, auth])

  // Fetch coursework from ALL enrolled courses for student view
  useEffect(() => {
    if (!auth || !courses.length) return
    // Only fetch for student role (not teacher viewing as teacher or parent)
    if (isTeacher && role === 'teacher') return
    if (role === 'parent') return

    if (auth.isMock) {
      // Build allCourseWork from mock data for all courses
      const mockAll = {}
      courses.forEach((c) => {
        mockAll[c.id] = { courseName: c.name, alternateLink: c.alternateLink, items: MOCK_ASSIGNMENTS }
      })
      setAllCourseWork(mockAll)
      return
    }

    let isMounted = true
    async function loadAllCourseWork() {
      setAllCourseWorkLoading(true)
      setAllCourseWorkError('')
      try {
        const results = await Promise.allSettled(
          courses.map(async (c) => {
            const cw = await fetchCourseWorkWithSubmissions(c.id, auth.accessToken)
            return { courseId: c.id, courseName: c.name, alternateLink: c.alternateLink, items: cw }
          })
        )
        if (isMounted) {
          const aggregated = {}
          results.forEach((r) => {
            if (r.status === 'fulfilled') {
              aggregated[r.value.courseId] = {
                courseName: r.value.courseName,
                alternateLink: r.value.alternateLink,
                items: r.value.items,
              }
            }
          })
          setAllCourseWork(aggregated)
        }
      } catch (err) {
        console.error('Failed to load coursework across all courses:', err)
        if (isMounted) {
          setAllCourseWorkError(err.message || 'Failed to load coursework from all classrooms.')
        }
      } finally {
        if (isMounted) {
          setAllCourseWorkLoading(false)
        }
      }
    }

    loadAllCourseWork()
    return () => {
      isMounted = false
    }
  }, [courses, auth, isTeacher, role])

  const handleParentConnectClick = () => {
    setPinInput('')
    setPinError('')
    setShowPinModal(true)
  }

  const handleVerifyPinSubmit = async (e) => {
    if (e) e.preventDefault()
    const isValid = await verifyParentSecurityPin(pinInput)
    if (!isValid) {
      setPinError('Incorrect 4-digit PIN. Please verify the access PIN with your teacher.')
      return
    }

    setShowPinModal(false)
    setPinError('')
    await handleConnectLive('parent')
  }

  const handleConnectLive = async (intendedRole = null) => {
    setLoading(true)
    setError('')
    try {
      const authData = await requestGoogleAccessToken()
      let userEmail = authData.user?.email || ''
      let isTeacherUser = isTeacherEmail(userEmail)

      // Fallback: check profile in Classroom API if email was not in GIS token response
      if (!isTeacherUser) {
        const roleResult = await determineRole(authData.accessToken, userEmail)
        if (roleResult.role === 'teacher') {
          isTeacherUser = true
        }
        if (roleResult.userProfile?.emailAddress) {
          userEmail = roleResult.userProfile.emailAddress
          authData.user = {
            ...authData.user,
            email: userEmail,
            name: roleResult.userProfile.name?.fullName || authData.user?.name,
            picture: roleResult.userProfile.photoUrl || authData.user?.picture,
          }
        }
      }

      // If user entered correct PIN or is intended as parent:
      let finalRole = 'student'
      if (intendedRole === 'parent') {
        finalRole = 'parent'
      } else if (isTeacherUser) {
        finalRole = 'teacher'
      } else {
        finalRole = 'student'
      }

      let fullAuth = { ...authData, role: finalRole, accountRole: finalRole }
      setRole(finalRole)
      if (finalRole === 'parent') {
        setActiveTab('parent')
      } else if (activeTab === 'parent' && finalRole === 'student') {
        setActiveTab('courses')
      }
      setAuth(fullAuth)
      saveAuth(fullAuth)

      // Synchronize session token with Jivanaut backend server
      try {
        const backendAuth = await authApi.googleLogin(authData.accessToken, finalRole.toUpperCase())
        if (backendAuth?.user?.email) {
          userEmail = backendAuth.user.email
          const updatedUser = {
            ...authData.user,
            email: backendAuth.user.email,
            name: backendAuth.user.name || authData.user?.name,
            picture: backendAuth.user.picture || authData.user?.picture,
            studentId: backendAuth.user.studentId,
            id: backendAuth.user.id,
          }
          fullAuth = { ...fullAuth, user: updatedUser }
          setAuth(fullAuth)
          saveAuth(fullAuth)
        }
      } catch (googleSyncErr) {
        console.warn('Backend Google login note:', googleSyncErr)
        try {
          const devLoginEmail = userEmail && userEmail !== 'Google Classroom Account'
            ? userEmail
            : 'student@jivanaut.com'
          const devAuth = await authApi.devLogin({
            email: devLoginEmail,
            role: finalRole.toUpperCase(),
            name: authData.user?.name || 'User',
          })
          if (devAuth?.user?.email) {
            const updatedUser = {
              ...authData.user,
              email: devAuth.user.email,
              name: devAuth.user.name || authData.user?.name,
              studentId: devAuth.user.studentId,
              id: devAuth.user.id,
            }
            fullAuth = { ...fullAuth, user: updatedUser }
            setAuth(fullAuth)
            saveAuth(fullAuth)
          }
        } catch (devFallbackErr) {
          console.warn('Backend dev-login fallback note:', devFallbackErr)
        }
      }
    } catch (err) {
      if (err.message === 'MISSING_CLIENT_ID') {
        setError('OAuth Client ID is missing. Add VITE_GOOGLE_CLIENT_ID in your .env file.')
      } else {
        setError(err.message || 'Failed to authenticate with Google.')
      }
    } finally {
      setLoading(false)
    }
  }

  const handleSwitchRole = (newRole) => {
    // Strictly forbid non-teachers from switching roles
    if (!isTeacher) {
      return
    }

    setRole(newRole)
    if (auth) {
      saveAuth({ ...auth, role: newRole })
    }
    if (newRole === 'parent') {
      setActiveTab('parent')
    } else {
      setActiveTab('courses')
    }
  }

  const handleDevLogin = async (devRole, devEmail, devName) => {
    setLoading(true)
    setError('')
    try {
      const res = await authApi.devLogin({
        email: devEmail,
        role: devRole,
        name: devName,
      })
      const fullAuth = {
        accessToken: res.token,
        isMock: false,
        isDevAuth: true,
        user: {
          email: res.user.email,
          name: res.user.name,
          role: res.user.role,
          id: res.user.id,
          studentId: res.user.studentId,
          parentId: res.user.parentId,
        },
        role: devRole.toLowerCase(),
        accountRole: devRole.toLowerCase(),
      }
      setRole(devRole.toLowerCase())
      if (devRole.toLowerCase() === 'parent') {
        setActiveTab('parent')
      } else {
        setActiveTab('courses')
      }
      setAuth(fullAuth)
      saveAuth(fullAuth)
    } catch (err) {
      console.error('Dev login error:', err)
      setError(err.message || 'Failed to authenticate via dev login')
    } finally {
      setLoading(false)
    }
  }

  const handleDisconnect = async () => {
    if (auth?.isDevAuth) {
      try {
        await authApi.logout()
      } catch (e) {
        console.warn('Logout error:', e)
      }
      clearAuth()
    } else if (auth && !auth.isMock) {
      signOutGoogle(auth.accessToken)
    } else {
      clearAuth()
    }
    setAuth(null)
    setRole(null)
    setCourses([])
    setSelectedCourse(null)
    setSelectedAssignment(null)
    setActiveTab('courses')
  }

  // Filter classrooms by search term and grade level
  const filteredCourses = courses.filter((c) => {
    const term = searchTerm.toLowerCase()
    const matchesSearch =
      !searchTerm ||
      (c.name && c.name.toLowerCase().includes(term)) ||
      (c.section && c.section.toLowerCase().includes(term)) ||
      (c.studentName && c.studentName.toLowerCase().includes(term))

    const matchesGrade =
      gradeFilter === 'all' ||
      (c.grade && c.grade.toLowerCase() === gradeFilter.toLowerCase()) ||
      (c.section && c.section.toLowerCase().includes(gradeFilter.toLowerCase()))

    return matchesSearch && matchesGrade
  })

  // Extract student name for the selected course (the teacher saves the student name as classroom name)
  const currentStudentName = useMemo(() => {
    if (role === 'student' && auth?.user?.name) {
      return auth.user.name
    }
    if (selectedCourse?.name) {
      const extracted = extractStudentAndSubjectFromClassroom(selectedCourse.name)
      if (extracted.studentName) return extracted.studentName
      return selectedCourse.name
    }
    if (selectedCourse?.studentName && selectedCourse.studentName !== 'Student') {
      return selectedCourse.studentName
    }
    return role === 'student' && auth?.user?.name ? auth.user.name : 'Student'
  }, [selectedCourse, role, auth?.user?.name])
  const analytics = calculateStudentAnalytics(courseWork)

  return (
    <article className="classroom-portal active" data-page="classroom">
      <br /><br />
      <header>
        <h2 className="h2 article-title">Google Classroom Portal</h2>
      </header>

      {/* Auth Banner & Controls */}
      <section className="classroom-auth-card">
        {!auth ? (
          <div className="classroom-connect-prompt">
            <div className="prompt-header">
              <div className="google-icon-wrapper">
                <ion-icon name="school-outline"></ion-icon>
              </div>
              <div>
                <h3 className="h3">Connect to Google Classroom</h3>
                <p className="classroom-desc">
                  Seamlessly sync 1-on-1 tutoring classrooms, assignments, student submissions, and parent progress reports.
                </p>
              </div>
            </div>

            {error && (
              <div className="classroom-error-banner">
                <ion-icon name="alert-circle-outline"></ion-icon>
                <span>{error}</span>
              </div>
            )}

            <div className="classroom-actions-row" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="google-connect-btn"
                onClick={() => handleConnectLive('student')}
                disabled={loading}
              >
                <ion-icon name="school-outline"></ion-icon>
                <span>{loading ? 'Connecting...' : 'Connect as Student'}</span>
              </button>

              <button
                type="button"
                className="google-connect-btn parent"
                onClick={handleParentConnectClick}
                disabled={loading}
                title="Strict Parent Dashboard only (Protected by 4-digit PIN)"
              >
                <ion-icon name="lock-closed-outline"></ion-icon>
                <span>Connect as Parent / Guardian</span>
              </button>
            </div>

            {/* Quick Local Backend Dev Authentication (Active when backend allows dev auth) */}
            {/* <div style={{ marginTop: '16px', padding: '16px', borderRadius: '8px', background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.08)' }}>
              <p style={{ margin: '0 0 10px', fontSize: '13px', color: '#ffb347', fontWeight: 600 }}>
                ⚡ Student Email Login (Matches Database Account)
              </p>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <input
                  type="email"
                  value={directStudentEmail}
                  onChange={(e) => setDirectStudentEmail(e.target.value)}
                  placeholder="Enter student email (e.g. subarshan195@gmail.com)"
                  style={{
                    flex: '1 1 240px',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    border: '1px solid rgba(255,255,255,0.2)',
                    background: 'rgba(0,0,0,0.3)',
                    color: '#fff',
                    fontSize: '13px',
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleDevLogin('STUDENT', directStudentEmail.trim().toLowerCase(), directStudentEmail.split('@')[0] || 'Student')}
                  disabled={loading || !directStudentEmail.trim()}
                  style={{ fontSize: '13px', padding: '8px 16px', borderRadius: '6px' }}
                >
                  🚀 Sign In as Student
                </button>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleDevLogin('STUDENT', 'subarshan195@gmail.com', 'Subarshan (Student)')}
                  disabled={loading}
                  style={{ fontSize: '12px', padding: '6px 12px', borderRadius: '6px' }}
                >
                  🧑‍🎓 Login as subarshan195@gmail.com
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleDevLogin('TEACHER', 'businesswithsubar@gmail.com', 'Subarshan (Teacher)')}
                  disabled={loading}
                  style={{ fontSize: '12px', padding: '6px 12px', borderRadius: '6px' }}
                >
                  👨‍🏫 Login as businesswithsubar@gmail.com
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleDevLogin('STUDENT', 'student@jivanaut.com', 'Demo Student')}
                  disabled={loading}
                  style={{ fontSize: '12px', padding: '6px 12px', borderRadius: '6px' }}
                >
                  Demo Student
                </button>
              </div>
            </div> */}

            {/* In-Product Privacy Notice (Google Verification Requirement) */}
            <div className="classroom-privacy-notice-box">
              <ion-icon name="shield-checkmark-outline"></ion-icon>
              <p>
                By connecting with Google Classroom, you authorize Jivanaut Test Prep to access your educational coursework in accordance with our{' '}
                <Link to="/privacy" className="privacy-inline-link">Privacy Policy</Link> and{' '}
                <Link to="/terms" className="privacy-inline-link">Terms of Service</Link>.
                We use industry-standard TLS encryption, store zero Google data on remote servers, and never sell or transfer your data.
              </p>
            </div>

            {!hasClientId && (
              <div className="classroom-info-box" style={{ marginTop: '14px' }}>
                <ion-icon name="information-circle-outline"></ion-icon>
                <div>
                  <strong>Google Cloud Setup Note:</strong> Add your <code>VITE_GOOGLE_CLIENT_ID</code> in <code>.env</code> to connect your live Google account.
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="classroom-connected-bar">
            <div className="user-profile-meta">
              <img
                src={auth.user.picture || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=80'}
                alt={auth.user.name}
                className="user-avatar"
              />
              <div>
                <div className="user-name-row">
                  <h4 className="h4 user-display-name">{auth.user.name}</h4>
                  <span className={`role-badge ${isTeacher && role === 'teacher' ? 'teacher' : role === 'parent' ? 'parent' : 'student'}`}>
                    {isTeacher && role === 'teacher'
                      ? 'TEACHER / LEAD MENTOR'
                      : role === 'parent'
                      ? 'PARENT PORTAL (READ-ONLY)'
                      : 'STUDENT WORKSPACE'}
                  </span>
                  {auth.isMock && <span className="mock-badge">PREVIEW MODE</span>}
                </div>
                <p className="user-email-text">{auth.user.email}</p>
              </div>
            </div>

            <div className="connected-controls">
              {isTeacher ? (
                /* Teacher Controls */
                <div className="preview-switch-group">
                  <button
                    type="button"
                    className={`role-switch-pill${role === 'teacher' && activeTab !== 'parent' ? ' active' : ''}`}
                    onClick={() => handleSwitchRole('teacher')}
                  >
                    👨‍🏫 Teacher Mode
                  </button>
                  <button
                    type="button"
                    className={`role-switch-pill${role === 'student' && activeTab !== 'parent' ? ' active' : ''}`}
                    onClick={() => handleSwitchRole('student')}
                  >
                    🧑‍🎓 Student Preview
                  </button>
                  <button
                    type="button"
                    className={`role-switch-pill${activeTab === 'parent' ? ' active' : ''}`}
                    onClick={() => handleSwitchRole('parent')}
                  >
                    👨‍👩‍👧 Parent Mode
                  </button>
                </div>
              ) : role === 'parent' ? (
                /* Parent Controls: Strictly locked into Parent Dashboard only (Read-Only) */
                <div className="preview-switch-group">
                  <span className="role-switch-pill active" style={{ cursor: 'default' }}>
                    👨‍👩‍👧 Parent Overview (Read-Only)
                  </span>
                </div>
              ) : (
                /* Student Controls: Only Student Workspace (Parent overview completely hidden) */
                <div className="preview-switch-group">
                  <span className="role-switch-pill active" style={{ cursor: 'default' }}>
                    🧑‍🎓 My Classroom
                  </span>
                </div>
              )}

              <button
                type="button"
                className="disconnect-btn"
                onClick={handleDisconnect}
              >
                <ion-icon name="log-out-outline"></ion-icon>
                <span>Disconnect</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Mathematics Partner (Visible on Login view) */}
      {!auth && (
        <section className="math-partner-section" aria-labelledby="math-partner-heading">
          <div className="math-partner-card">
            <div className="math-partner-body">
              <div className="math-partner-icon" aria-hidden="true">
                <ion-icon name="calculator-outline"></ion-icon>
              </div>
              <div className="math-partner-content">
                <span className="math-partner-badge">
                  <ion-icon name="sparkles-outline"></ion-icon>
                  <span>Recommended Math Partner</span>
                </span>
                <h3 id="math-partner-heading" className="h3 math-partner-title">
                  Looking for Mathematics Tutoring?
                </h3>
                <p className="math-partner-text">
                  Jivanaut Test Prep focuses exclusively on Life Sciences. If you need dedicated Mathematics support, we warmly recommend
                  NxtStep Tutoring for personalized coaching.
                </p>
              </div>
            </div>

            <div className="math-partner-action">
              <a
                href={MATH_PARTNER_URL}
                className="math-partner-btn"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>Contact for Maths</span>
                <ion-icon name="arrow-forward-outline"></ion-icon>
              </a>
              <span className="math-partner-domain">nxtsteptutoring.com</span>
            </div>
          </div>
        </section>
      )}

      {/* Main Dashboard Content (Visible when authenticated) */}
      {auth && (
        <section className="classroom-dashboard-container">
          {error && (
            <div className="classroom-error-banner" style={{ marginBottom: '20px' }}>
              <ion-icon name="alert-circle-outline"></ion-icon>
              <div>
                <strong>Google Classroom Security Note:</strong> {error}
              </div>
            </div>
          )}

          {/* Main Tri-Portal Tabs */}
          {role === 'parent' ? (
            <div
              className="parent-portal-notice-bar"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 20px',
                borderRadius: '12px',
                background: 'var(--border-gradient-onyx)',
                marginBottom: '24px',
                border: '1px solid rgba(255, 179, 71, 0.25)',
                position: 'relative',
                overflow: 'hidden',
                flexWrap: 'wrap',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <ion-icon name="shield-checkmark" style={{ color: '#ffb347', fontSize: '24px' }}></ion-icon>
                <div>
                  <h4 className="h4" style={{ margin: 0, color: 'var(--white-2, #fff)' }}>
                    👨‍👩‍👧 Executive Parent Dashboard
                  </h4>
                  <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--light-gray-70, #aaa)' }}>
                    Confidential Academic Progress Monitoring for <strong>{currentStudentName}</strong> (Read-Only)
                  </p>
                </div>
              </div>
              <span
                className="parent-scope-pill"
                style={{
                  background: 'rgba(255, 179, 71, 0.15)',
                  color: '#ffb347',
                  padding: '6px 14px',
                  borderRadius: '20px',
                  fontSize: '12px',
                  fontWeight: 600,
                  border: '1px solid rgba(255, 179, 71, 0.3)',
                }}
              >
                1-on-1 Mentorship: {selectedCourse?.name || 'Classroom'}
              </span>
            </div>
          ) : (
            <div className="dashboard-nav-tabs">
              <button
                className={`dashboard-tab${activeTab === 'courses' ? ' active' : ''}`}
                onClick={() => setActiveTab('courses')}
              >
                <ion-icon name="grid-outline"></ion-icon>
                <span>{isTeacher && role === 'teacher' ? `Classrooms (${courses.length})` : 'My Classroom'}</span>
              </button>
              <button
                className={`dashboard-tab${activeTab === 'homework' ? ' active' : ''}`}
                onClick={() => setActiveTab('homework')}
              >
                <ion-icon name="book-outline"></ion-icon>
                <span>{isTeacher && role === 'teacher' ? 'Homework & Assignments' : 'My Homework & Tasks'}</span>
              </button>
              <button
                className={`dashboard-tab${activeTab === 'grades' ? ' active' : ''}`}
                onClick={() => setActiveTab('grades')}
              >
                <ion-icon name="ribbon-outline"></ion-icon>
                <span>{isTeacher && role === 'teacher' ? 'Submissions & Marks' : 'My Marks & Grades'}</span>
              </button>
              {isTeacher && (
                <button
                  className={`dashboard-tab highlight-parent${activeTab === 'parent' ? ' active' : ''}`}
                  onClick={() => setActiveTab('parent')}
                >
                  <ion-icon name="people-outline"></ion-icon>
                  <span>👨‍👩‍👧 Parent Dashboard</span>
                </button>
              )}
              {isTeacher && role === 'teacher' && (
                <button
                  className={`dashboard-tab highlight-announcement${activeTab === 'announcements' ? ' active' : ''}`}
                  onClick={() => setActiveTab('announcements')}
                >
                  <ion-icon name="megaphone-outline"></ion-icon>
                  <span>📢 Session Updates</span>
                </button>
              )}
              <button
                className={`dashboard-tab highlight-questionbank${activeTab === 'questionBanks' ? ' active' : ''}`}
                onClick={() => setActiveTab('questionBanks')}
              >
                <ion-icon name="help-circle-outline"></ion-icon>
                <span>{isTeacher && role === 'teacher' ? '📚 Question Banks' : '📝 Practice Quizzes'}</span>
              </button>
            </div>
          )}

          {/* ======================================================= */}
          {/* TAB 1: CLASSROOMS / COURSES                             */}
          {/* ======================================================= */}
          {activeTab === 'courses' && (
            <div className="tab-pane">
              {isTeacher && role === 'teacher' ? (
                <>
                  {/* Teacher Command Overview Stats */}
                  <div className="dashboard-stats-row">
                    <div className="stat-card">
                      <div className="stat-num">{courses.length}</div>
                      <div className="stat-label">Active 1-on-1 Classrooms</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-num">{courseWork.length * courses.length}</div>
                      <div className="stat-label">Total Coursework Items</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-num">93.4%</div>
                      <div className="stat-label">Student Average GPA</div>
                    </div>
                    <div
                      className="stat-card highlight clickable"
                      onClick={() => setActiveTab('grades')}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && setActiveTab('grades')}
                    >
                      <div className="stat-num">
                        {courseWork.filter((item) => {
                          const sub = item.submission
                          return sub && sub.state === 'TURNED_IN' && sub.assignedGrade == null
                        }).length}
                      </div>
                      <div className="stat-label">Pending Teacher Reviews</div>
                    </div>
                  </div>

                  {/* Filter Chips & Search Bar */}
                  <div className="filter-and-search-row">
                    <div className="search-input-group">
                      <ion-icon name="search-outline"></ion-icon>
                      <input
                        type="text"
                        placeholder="Search student or subject..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="results-meta-bar">
                    <span>Showing {filteredCourses.length} of {courses.length} 1-on-1 tutoring classrooms</span>
                  </div>

                  {/* Classrooms Grid (All 20) */}
                  {courses.length === 0 ? (
                    <div className="empty-state-card" style={{ marginTop: '20px' }}>
                      <ion-icon name="school-outline"></ion-icon>
                      <h4 className="h4">No Classrooms Returned for {auth.user?.email}</h4>
                      <p>
                        Google Classroom returned 0 active courses for this Google account.
                      </p>
                      <p style={{ marginTop: '8px', fontSize: '13px', color: 'var(--light-gray-70, #aaa)' }}>
                        If your 20 classrooms were created under another Google email or Google Workspace account, disconnect and log in with that account.
                      </p>
                      <div style={{ marginTop: '16px', display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                        <a
                          href="https://classroom.google.com/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hero-cta-btn primary"
                        >
                          <span>Check classroom.google.com</span>
                          <ion-icon name="open-outline"></ion-icon>
                        </a>
                        <button
                          type="button"
                          className="hero-cta-btn secondary"
                          onClick={() => {
                            setCourses(MOCK_20_CLASSROOMS)
                            setSelectedCourse(MOCK_20_CLASSROOMS[0])
                            setCourseWork(MOCK_ASSIGNMENTS)
                          }}
                        >
                          <span>Load Sample 20 Classrooms</span>
                          <ion-icon name="layers-outline"></ion-icon>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="classrooms-grid">
                      {filteredCourses.map((c) => (
                        <div
                          key={c.id}
                          className={`classroom-card${selectedCourse?.id === c.id ? ' selected' : ''}`}
                          onClick={() => setSelectedCourse(c)}
                        >
                          <div className="classroom-card-header">
                            <span className="classroom-tag">{c.grade || '1-on-1'}</span>
                            <span className="student-subject-tag">{c.subject || 'AP Science'}</span>
                          </div>

                          <h4 className="h4 classroom-title">{c.name}</h4>
                          <p className="classroom-section-text">{c.section || c.descriptionHeading}</p>

                          <div className="classroom-card-actions-row">
                            <button
                              type="button"
                              className="card-action-btn primary"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedCourse(c)
                                setActiveTab('homework')
                              }}
                            >
                              <ion-icon name="book-outline"></ion-icon>
                              <span>Homework</span>
                            </button>

                            <button
                              type="button"
                              className="card-action-btn secondary"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedCourse(c)
                                setActiveTab('grades')
                              }}
                            >
                              <ion-icon name="ribbon-outline"></ion-icon>
                              <span>Marks</span>
                            </button>

                            <button
                              type="button"
                              className="card-action-btn parent-btn"
                              title="Generate parent progress report"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedCourse(c)
                                setActiveTab('parent')
                              }}
                            >
                              <ion-icon name="people-outline"></ion-icon>
                              <span>Parent</span>
                            </button>

                            <button
                              type="button"
                              className="card-action-btn announcement-btn"
                              title="Post session announcement"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedCourse(c)
                                setActiveTab('announcements')
                              }}
                            >
                              <ion-icon name="megaphone-outline"></ion-icon>
                              <span>Update</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                /* Student View (Sprint 4: Only student's enrolled course) */
                <div className="student-single-course-view">
                  {courses.length > 0 ? (
                    courses.map((c) => (
                      <div key={c.id} className="student-classroom-container">
                        <div className="student-classroom-hero">
                          <div className="classroom-hero-badge">YOUR 1-ON-1 CLASSROOM</div>
                          <h3 className="h3 hero-course-title">{c.name}</h3>
                          <p className="hero-course-sub">{c.section || 'Private Tutoring Mentorship'}</p>

                          <div className="course-quick-actions">
                            <button
                              type="button"
                              className="hero-cta-btn primary"
                              onClick={() => setActiveTab('homework')}
                            >
                              <span>View Homework & Assignments</span>
                              <ion-icon name="book-outline"></ion-icon>
                            </button>
                            <button
                              type="button"
                              className="hero-cta-btn secondary"
                              onClick={() => setActiveTab('grades')}
                            >
                              <span>View My Marks & Feedback</span>
                              <ion-icon name="ribbon-outline"></ion-icon>
                            </button>
                          </div>


                          {c.alternateLink && (
                            <div className="external-classroom-shortcut">
                              <a
                                href={c.alternateLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="external-subtle-link"
                              >
                                <ion-icon name="open-outline"></ion-icon>
                                <span>Optional: Open in Google Classroom app</span>
                              </a>
                            </div>
                          )}
                        </div>

                        {/* Direct In-Website Quick Homework Glance */}
                        <div className="student-quick-tasks-section">
                          <div className="quick-tasks-header">
                            <h4 className="h4">Your Active Tasks (Click to view full instructions)</h4>
                            <span className="tasks-count-pill">{courseWork.length} Items</span>
                          </div>

                          <div className="quick-tasks-grid">
                            {courseWork.map((item) => {
                              const dueStr = item.dueDate
                                ? `${item.dueDate.month}/${item.dueDate.day}/${item.dueDate.year}`
                                : 'No deadline'
                              const subState = item.submission?.state || 'ASSIGNED'
                              return (
                                <div
                                  key={item.id}
                                  className="quick-task-item"
                                  onClick={() => setSelectedAssignment(item)}
                                >
                                  <div className="quick-task-top">
                                    <span className={`status-pill ${subState.toLowerCase()}`}>
                                      {subState === 'RETURNED'
                                        ? 'Graded ✓'
                                        : subState === 'TURNED_IN'
                                        ? 'Submitted'
                                        : 'Due Soon'}
                                    </span>
                                    <span className="due-pill">{dueStr}</span>
                                  </div>
                                  <h5 className="h5 quick-task-title">{item.title}</h5>
                                  <div className="quick-task-footer">
                                    <span>{item.maxPoints || 20} Max Points</span>
                                    <span className="quick-task-link">Inspect Task →</span>
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state-card">
                      <ion-icon name="alert-circle-outline"></ion-icon>
                      <h4 className="h4">No Enrolled Courses Found</h4>
                      <p>Your Google account is not currently enrolled as a student in any active tutoring classroom.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ======================================================= */}
          {/* TAB 2: HOMEWORK & ASSIGNMENTS                           */}
          {/* ======================================================= */}
          {activeTab === 'homework' && (
            <div className="tab-pane">
              {isTeacher && role === 'teacher' ? (
                /* ── Teacher View: single selected course ── */
                <>
                  <div className="course-context-header">
                    <div>
                      <h3 className="h3">
                        {selectedCourse ? selectedCourse.name : 'Coursework & Assignments'}
                      </h3>
                      <p className="context-sub">
                        Direct live coursework and prompts synced from Google Classroom. Click any assignment to inspect instructions.
                      </p>
                    </div>
                  </div>

                  <div className="assignments-list">
                    {loadingCourseWork ? (
                      <div className="empty-state-card" style={{ padding: '36px' }}>
                        <ion-icon name="sync-outline" style={{ animation: 'spin 1s linear infinite' }}></ion-icon>
                        <h4 className="h4" style={{ marginTop: '12px' }}>Loading Real Coursework...</h4>
                        <p>Fetching active assignments directly from Google Classroom.</p>
                      </div>
                    ) : courseWorkError ? (
                      <div className="empty-state-card" style={{ borderColor: 'rgba(248, 113, 113, 0.4)' }}>
                        <ion-icon name="alert-circle-outline" style={{ color: 'var(--error, #F87171)' }}></ion-icon>
                        <h4 className="h4" style={{ color: 'var(--error, #F87171)' }}>Google Classroom Permission Required</h4>
                        <p>{courseWorkError}</p>
                        <div style={{ marginTop: '16px' }}>
                          <button
                            type="button"
                            className="hero-cta-btn primary"
                            onClick={handleConnectLive}
                          >
                            <span>Grant Classroom Permissions</span>
                            <ion-icon name="shield-checkmark-outline"></ion-icon>
                          </button>
                        </div>
                      </div>
                    ) : courseWork.length > 0 ? (
                      courseWork.map((item) => {
                        const dueStr = item.dueDate
                          ? `${item.dueDate.month}/${item.dueDate.day}/${item.dueDate.year}`
                          : 'No due date'
                        const subState = item.submission?.state || 'ASSIGNED'
                        return (
                          <div
                            key={item.id}
                            className="assignment-card clickable"
                            onClick={() => setSelectedAssignment(item)}
                          >
                            <div className="assignment-main">
                              <div className="assignment-title-row">
                                <h4 className="h4 assignment-title">{item.title}</h4>
                                <span className={`status-pill ${subState.toLowerCase()}`}>
                                  {subState === 'RETURNED'
                                    ? 'Graded ✓'
                                    : subState === 'TURNED_IN'
                                    ? 'Submitted'
                                    : 'Assigned'}
                                </span>
                              </div>
                              <p className="assignment-desc">
                                {item.description || 'No additional instructions provided for this coursework item.'}
                              </p>
                              <div className="assignment-meta-row">
                                <span>
                                  <ion-icon name="calendar-outline"></ion-icon> Due: {dueStr}
                                </span>
                                <span>
                                  <ion-icon name="ribbon-outline"></ion-icon> Max Points: {item.maxPoints || 100}
                                </span>
                                {item.submission?.assignedGrade != null && (
                                  <span className="grade-badge">
                                    Grade: {item.submission.assignedGrade} / {item.maxPoints || 100}
                                  </span>
                                )}
                                {item.submissions && item.submissions.length > 1 && (
                                  <span className="grade-badge" style={{ background: 'rgba(92, 149, 240, 0.15)', color: '#5c95f0' }}>
                                    {item.submissions.length} Submissions
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="assignment-action">
                              <button
                                type="button"
                                className="view-assignment-btn"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setSelectedAssignment(item)
                                }}
                              >
                                <span>Inspect Prompt</span>
                                <ion-icon name="document-text-outline"></ion-icon>
                              </button>
                            </div>
                          </div>
                        )
                      })
                    ) : (
                      <div className="empty-state-card">
                        <ion-icon name="document-text-outline"></ion-icon>
                        <h4 className="h4">No Coursework Found</h4>
                        <p>No active assignments were returned for {selectedCourse?.name || 'this classroom'}.</p>
                        {selectedCourse?.alternateLink && (
                          <div style={{ marginTop: '16px' }}>
                            <a
                              href={selectedCourse.alternateLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hero-cta-btn secondary"
                            >
                              <span>Open in Google Classroom App</span>
                              <ion-icon name="open-outline"></ion-icon>
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                /* ── Student View: ALL enrolled classrooms ── */
                <>
                  <div className="course-context-header">
                    <div>
                      <h3 className="h3">My Homework & Tasks</h3>
                      <p className="context-sub">
                        All assignments across your enrolled classrooms. Click any assignment to inspect instructions.
                      </p>
                    </div>
                  </div>

                  {allCourseWorkLoading ? (
                    <div className="empty-state-card" style={{ padding: '36px' }}>
                      <ion-icon name="sync-outline" style={{ animation: 'spin 1s linear infinite' }}></ion-icon>
                      <h4 className="h4" style={{ marginTop: '12px' }}>Loading Coursework from All Classrooms...</h4>
                      <p>Fetching assignments from {courses.length} enrolled classroom{courses.length !== 1 ? 's' : ''}.</p>
                    </div>
                  ) : allCourseWorkError ? (
                    <div className="empty-state-card" style={{ borderColor: 'rgba(248, 113, 113, 0.4)' }}>
                      <ion-icon name="alert-circle-outline" style={{ color: 'var(--error, #F87171)' }}></ion-icon>
                      <h4 className="h4" style={{ color: 'var(--error, #F87171)' }}>Failed to Load Coursework</h4>
                      <p>{allCourseWorkError}</p>
                    </div>
                  ) : Object.keys(allCourseWork).length > 0 ? (
                    Object.entries(allCourseWork).map(([courseId, courseData]) => (
                      <div key={courseId} className="student-all-course-section" style={{ marginBottom: '28px' }}>
                        <div className="course-section-header" style={{
                          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                          gap: '12px', flexWrap: 'wrap', marginBottom: '14px',
                          padding: '10px 16px', borderRadius: '10px',
                          background: 'var(--border-gradient-onyx)', position: 'relative',
                        }}>
                          <div style={{ position: 'absolute', inset: '1px', background: 'var(--bg-gradient-jet)', borderRadius: 'inherit', zIndex: 0 }}></div>
                          <div style={{ position: 'relative', zIndex: 1 }}>
                            <h4 className="h4" style={{ color: 'var(--orange-yellow-crayola)', marginBottom: '2px' }}>
                              <ion-icon name="school-outline" style={{ marginRight: '6px', fontSize: '16px', verticalAlign: '-2px' }}></ion-icon>
                              {courseData.courseName}
                            </h4>
                            <span style={{ fontSize: '11px', color: 'var(--light-gray-70, #aaa)' }}>
                              {courseData.items.length} assignment{courseData.items.length !== 1 ? 's' : ''}
                            </span>
                          </div>
                          {courseData.alternateLink && (
                            <a
                              href={courseData.alternateLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                position: 'relative', zIndex: 1,
                                fontSize: '11px', color: 'var(--light-gray)',
                                textDecoration: 'none', display: 'inline-flex',
                                alignItems: 'center', gap: '4px',
                              }}
                            >
                              <ion-icon name="open-outline"></ion-icon> Open in Classroom
                            </a>
                          )}
                        </div>

                        <div className="assignments-list">
                          {courseData.items.length > 0 ? (
                            courseData.items.map((item) => {
                              const dueStr = item.dueDate
                                ? `${item.dueDate.month}/${item.dueDate.day}/${item.dueDate.year}`
                                : 'No due date'
                              const subState = item.submission?.state || 'ASSIGNED'
                              return (
                                <div
                                  key={`${courseId}-${item.id}`}
                                  className="assignment-card clickable"
                                  onClick={() => setSelectedAssignment(item)}
                                >
                                  <div className="assignment-main">
                                    <div className="assignment-title-row">
                                      <h4 className="h4 assignment-title">{item.title}</h4>
                                      <span className={`status-pill ${subState.toLowerCase()}`}>
                                        {subState === 'RETURNED'
                                          ? 'Graded ✓'
                                          : subState === 'TURNED_IN'
                                          ? 'Submitted'
                                          : 'Assigned'}
                                      </span>
                                    </div>
                                    <p className="assignment-desc">
                                      {item.description || 'No additional instructions provided for this coursework item.'}
                                    </p>
                                    <div className="assignment-meta-row">
                                      <span>
                                        <ion-icon name="calendar-outline"></ion-icon> Due: {dueStr}
                                      </span>
                                      <span>
                                        <ion-icon name="ribbon-outline"></ion-icon> Max Points: {item.maxPoints || 100}
                                      </span>
                                      {item.submission?.assignedGrade != null && (
                                        <span className="grade-badge">
                                          Grade: {item.submission.assignedGrade} / {item.maxPoints || 100}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="assignment-action">
                                    <button
                                      type="button"
                                      className="view-assignment-btn"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setSelectedAssignment(item)
                                      }}
                                    >
                                      <span>Inspect Prompt</span>
                                      <ion-icon name="document-text-outline"></ion-icon>
                                    </button>
                                  </div>
                                </div>
                              )
                            })
                          ) : (
                            <div className="empty-state-card" style={{ padding: '20px' }}>
                              <ion-icon name="document-text-outline"></ion-icon>
                              <p style={{ marginTop: '8px' }}>No active assignments for {courseData.courseName}.</p>
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="empty-state-card">
                      <ion-icon name="document-text-outline"></ion-icon>
                      <h4 className="h4">No Coursework Found</h4>
                      <p>No active assignments were returned for your enrolled classrooms.</p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ======================================================= */}
          {/* TAB 3: SUBMISSIONS & MARKS                              */}
          {/* ======================================================= */}
          {activeTab === 'grades' && (
            <div className="tab-pane">
              {isTeacher && role === 'teacher' ? (
                /* ── Teacher View: single selected course grades ── */
                <>
                  <div className="grades-summary-card">
                    <div className="summary-col">
                      <span className="summary-label">Course / Classroom</span>
                      <strong className="summary-value">{selectedCourse?.name || 'Classroom'}</strong>
                    </div>
                    <div className="summary-col">
                      <span className="summary-label">Completion Rate</span>
                      <strong className="summary-value">
                        {courseWork.length > 0
                          ? `${analytics.completionRate}% (${analytics.completedHomework.length} of ${courseWork.length} Completed)`
                          : '0% (0 Items)'}
                      </strong>
                    </div>
                    <div className="summary-col">
                      <span className="summary-label">Cumulative Average</span>
                      <strong className="summary-value highlight">
                        {courseWork.length > 0
                          ? `${analytics.averagePercentage}% (Grade ${analytics.letterGrade})`
                          : '—'}
                      </strong>
                    </div>
                  </div>

                  <div className="marks-table-wrapper">
                    {loadingCourseWork ? (
                      <div className="empty-state-card" style={{ padding: '36px' }}>
                        <ion-icon name="sync-outline" style={{ animation: 'spin 1s linear infinite' }}></ion-icon>
                        <h4 className="h4" style={{ marginTop: '12px' }}>Fetching Real Submissions & Marks...</h4>
                        <p>Querying student submission records and scores from Google Classroom.</p>
                      </div>
                    ) : courseWorkError ? (
                      <div className="empty-state-card" style={{ borderColor: 'rgba(248, 113, 113, 0.4)' }}>
                        <ion-icon name="alert-circle-outline" style={{ color: 'var(--error, #F87171)' }}></ion-icon>
                        <h4 className="h4" style={{ color: 'var(--error, #F87171)' }}>Google Classroom Permission Required</h4>
                        <p>{courseWorkError}</p>
                        <div style={{ marginTop: '16px' }}>
                          <button
                            type="button"
                            className="hero-cta-btn primary"
                            onClick={handleConnectLive}
                          >
                            <span>Grant Classroom Permissions</span>
                            <ion-icon name="shield-checkmark-outline"></ion-icon>
                          </button>
                        </div>
                      </div>
                    ) : courseWork.length === 0 ? (
                      <div className="empty-state-card">
                        <ion-icon name="ribbon-outline"></ion-icon>
                        <h4 className="h4">No Submissions Found</h4>
                        <p>No coursework submissions or scores have been recorded for {selectedCourse?.name || 'this classroom'} yet.</p>
                      </div>
                    ) : (
                      <table className="marks-table">
                        <thead>
                          <tr>
                            <th>Assignment</th>
                            <th>Status</th>
                            <th>Turned In</th>
                            <th>Score</th>
                            <th>Student / Instructor Notes</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {courseWork.map((item) => {
                            const sub = item.submission
                            return (
                              <tr
                                key={item.id}
                                className="clickable-table-row"
                                onClick={() => setSelectedAssignment(item)}
                              >
                                <td>
                                  <strong>{item.title}</strong>
                                  {sub?.studentName && sub.studentName !== 'Enrolled Student' && (
                                    <div style={{ fontSize: '11px', color: 'var(--light-gray-70, #aaa)' }}>
                                      Student: {sub.studentName}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <span className={`status-pill ${sub?.state?.toLowerCase() || 'assigned'}`}>
                                    {sub?.state === 'RETURNED'
                                      ? 'Graded ✓'
                                      : sub?.state === 'TURNED_IN'
                                      ? 'Submitted'
                                      : 'Assigned'}
                                  </span>
                                </td>
                                <td>{sub?.turnInTime ? new Date(sub.turnInTime).toLocaleDateString() : '—'}</td>
                                <td>
                                  {sub?.assignedGrade != null ? (
                                    <span className="grade-badge">
                                      {sub.assignedGrade} / {item.maxPoints || 100}
                                    </span>
                                  ) : (
                                    <span className="text-muted">—</span>
                                  )}
                                </td>
                                <td className="feedback-preview-cell">
                                  {sub?.teacherFeedback ? (
                                    <span className="feedback-snippet">{sub.teacherFeedback}</span>
                                  ) : sub?.state === 'TURNED_IN' ? (
                                    <span className="text-muted">Turned In · Pending Grading</span>
                                  ) : (
                                    <span className="text-muted">Assigned</span>
                                  )}
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="table-action-link"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setSelectedAssignment(item)
                                    }}
                                  >
                                    Inspect
                                  </button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              ) : (
                /* ── Student View: ALL enrolled classrooms grades ── */
                <>
                  {allCourseWorkLoading ? (
                    <div className="empty-state-card" style={{ padding: '36px' }}>
                      <ion-icon name="sync-outline" style={{ animation: 'spin 1s linear infinite' }}></ion-icon>
                      <h4 className="h4" style={{ marginTop: '12px' }}>Fetching Marks from All Classrooms...</h4>
                      <p>Querying submission records and scores from {courses.length} enrolled classroom{courses.length !== 1 ? 's' : ''}.</p>
                    </div>
                  ) : allCourseWorkError ? (
                    <div className="empty-state-card" style={{ borderColor: 'rgba(248, 113, 113, 0.4)' }}>
                      <ion-icon name="alert-circle-outline" style={{ color: 'var(--error, #F87171)' }}></ion-icon>
                      <h4 className="h4" style={{ color: 'var(--error, #F87171)' }}>Failed to Load Grades</h4>
                      <p>{allCourseWorkError}</p>
                    </div>
                  ) : Object.keys(allCourseWork).length > 0 ? (
                    Object.entries(allCourseWork).map(([courseId, courseData]) => {
                      const courseAnalytics = calculateStudentAnalytics(courseData.items)
                      return (
                        <div key={courseId} style={{ marginBottom: '28px' }}>
                          <div className="grades-summary-card">
                            <div className="summary-col">
                              <span className="summary-label">Course / Classroom</span>
                              <strong className="summary-value">{courseData.courseName}</strong>
                            </div>
                            <div className="summary-col">
                              <span className="summary-label">Completion Rate</span>
                              <strong className="summary-value">
                                {courseData.items.length > 0
                                  ? `${courseAnalytics.completionRate}% (${courseAnalytics.completedHomework.length} of ${courseData.items.length} Completed)`
                                  : '0% (0 Items)'}
                              </strong>
                            </div>
                            <div className="summary-col">
                              <span className="summary-label">Cumulative Average</span>
                              <strong className="summary-value highlight">
                                {courseData.items.length > 0
                                  ? `${courseAnalytics.averagePercentage}% (Grade ${courseAnalytics.letterGrade})`
                                  : '—'}
                              </strong>
                            </div>
                          </div>

                          <div className="marks-table-wrapper">
                            {courseData.items.length === 0 ? (
                              <div className="empty-state-card" style={{ padding: '20px' }}>
                                <ion-icon name="ribbon-outline"></ion-icon>
                                <p style={{ marginTop: '8px' }}>No submissions found for {courseData.courseName}.</p>
                              </div>
                            ) : (
                              <table className="marks-table">
                                <thead>
                                  <tr>
                                    <th>Assignment</th>
                                    <th>Status</th>
                                    <th>Turned In</th>
                                    <th>Score</th>
                                    <th>Student / Instructor Notes</th>
                                    <th>Action</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {courseData.items.map((item) => {
                                    const sub = item.submission
                                    return (
                                      <tr
                                        key={`${courseId}-${item.id}`}
                                        className="clickable-table-row"
                                        onClick={() => setSelectedAssignment(item)}
                                      >
                                        <td>
                                          <strong>{item.title}</strong>
                                        </td>
                                        <td>
                                          <span className={`status-pill ${sub?.state?.toLowerCase() || 'assigned'}`}>
                                            {sub?.state === 'RETURNED'
                                              ? 'Graded ✓'
                                              : sub?.state === 'TURNED_IN'
                                              ? 'Submitted'
                                              : 'Assigned'}
                                          </span>
                                        </td>
                                        <td>{sub?.turnInTime ? new Date(sub.turnInTime).toLocaleDateString() : '—'}</td>
                                        <td>
                                          {sub?.assignedGrade != null ? (
                                            <span className="grade-badge">
                                              {sub.assignedGrade} / {item.maxPoints || 100}
                                            </span>
                                          ) : (
                                            <span className="text-muted">—</span>
                                          )}
                                        </td>
                                        <td className="feedback-preview-cell">
                                          {sub?.teacherFeedback ? (
                                            <span className="feedback-snippet">{sub.teacherFeedback}</span>
                                          ) : sub?.state === 'TURNED_IN' ? (
                                            <span className="text-muted">Turned In · Pending Grading</span>
                                          ) : (
                                            <span className="text-muted">Assigned</span>
                                          )}
                                        </td>
                                        <td>
                                          <button
                                            type="button"
                                            className="table-action-link"
                                            onClick={(e) => {
                                              e.stopPropagation()
                                              setSelectedAssignment(item)
                                            }}
                                          >
                                            Inspect
                                          </button>
                                        </td>
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                            )}
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="empty-state-card">
                      <ion-icon name="ribbon-outline"></ion-icon>
                      <h4 className="h4">No Submissions Found</h4>
                      <p>No coursework submissions or scores have been recorded for your enrolled classrooms yet.</p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ======================================================= */}
          {/* TAB 4: 👨‍👩‍👧 PARENT DASHBOARD                               */}
          {/* ======================================================= */}
          {activeTab === 'parent' && (
            <div className="tab-pane">
              <ParentDashboard
                studentName={currentStudentName}
                courseName={selectedCourse?.name || '1-on-1 Tutoring Mentorship'}
                selectedCourse={selectedCourse}
                courseWork={courseWork}
                loadingCourseWork={loadingCourseWork}
                onSelectAssignment={(item) => setSelectedAssignment(item)}
                allCourses={courses}
                onSelectCourse={(course) => setSelectedCourse(course)}
                isTeacherView={isTeacher || role === 'teacher'}
                teacherName={
                  auth?.user?.name && !auth.user.name.toLowerCase().includes('subarshan')
                    ? auth.user.name
                    : 'Steena Antony'
                }
                announcements={announcements || []}
              />
            </div>
          )}

          {/* ======================================================= */}
          {/* TAB 5: 📢 SESSION ANNOUNCEMENTS (TEACHER ONLY)          */}
          {/* ======================================================= */}
          {activeTab === 'announcements' && isTeacher && role === 'teacher' && (
            <div className="tab-pane">
              <SessionAnnouncementGenerator
                courses={courses}
                selectedCourse={selectedCourse}
                onSelectCourse={(course) => setSelectedCourse(course)}
                auth={auth}
                defaultTeacherName={auth?.user?.name || 'Steena'}
              />
            </div>
          )}

          {/* ======================================================= */}
          {/* TAB 6: 📚 QUESTION BANKS / PRACTICE QUIZZES             */}
          {/* ======================================================= */}
          {activeTab === 'questionBanks' && (
            <div className="tab-pane">
              {isTeacher && role === 'teacher' ? (
                <QuestionBankList onLaunchQuiz={(bankId) => setPreviewBankId(bankId)} />
              ) : (
                <StudentQuizList
                  auth={auth}
                  onLaunchQuiz={(bankId, options = null) => {
                    setPreviewBankId(bankId)
                    setQuizViewOptions(options)
                  }}
                  onSignIn={() => handleConnectLive('student')}
                />
              )}
            </div>
          )}
        </section>
      )}

      {/* Question Bank Quiz Modal / Runner */}
      {previewBankId && (
        <div className="qb-quiz-overlay-modal">
          <QuizRunner
            bankId={previewBankId}
            isPreview={isTeacher && role === 'teacher'}
            initialViewResult={quizViewOptions?.viewResult || false}
            initialIsRetest={quizViewOptions?.isRetest || false}
            onClosePreview={() => {
              setPreviewBankId(null)
              setQuizViewOptions(null)
            }}
          />
        </div>
      )}

      {/* Assignment Detail Modal */}
      {selectedAssignment && (
        <AssignmentModal
          assignment={selectedAssignment}
          courseName={selectedCourse?.name}
          onClose={() => setSelectedAssignment(null)}
        />
      )}

      {/* Pre-OAuth 4-Digit Parent Security PIN Modal */}
      {showPinModal && (
        <div
          className="parent-pin-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pin-modal-title"
          onClick={() => {
            setShowPinModal(false)
            setPinError('')
          }}
        >
          <div
            className="parent-pin-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pin-modal-header">
              <div className="pin-modal-icon-wrap">
                <ion-icon name="shield-checkmark-outline"></ion-icon>
              </div>
              <div>
                <h3 id="pin-modal-title" className="h3 pin-modal-title">Parent Security PIN</h3>
                <p className="pin-modal-subtitle">
                  Enter your 4-digit security PIN to unlock the parent overview and report card.
                </p>
              </div>
              <button
                type="button"
                className="pin-modal-close-btn"
                onClick={() => {
                  setShowPinModal(false)
                  setPinError('')
                }}
                aria-label="Close PIN modal"
              >
                <ion-icon name="close-outline"></ion-icon>
              </button>
            </div>

            <form onSubmit={handleVerifyPinSubmit} className="pin-modal-form">
              <div className="pin-input-group">
                <label htmlFor="parent-pin-input" className="pin-input-label">
                  4-Digit Access PIN
                </label>
                <input
                  id="parent-pin-input"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={4}
                  autoFocus
                  placeholder="••••"
                  value={pinInput}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, '').slice(0, 4)
                    setPinInput(val)
                    if (pinError) setPinError('')
                  }}
                  className={`pin-code-input ${pinError ? 'error' : ''}`}
                />
              </div>

              {pinError && (
                <div className="pin-error-alert" role="alert">
                  <ion-icon name="alert-circle-outline"></ion-icon>
                  <span>{pinError}</span>
                </div>
              )}

              <div className="pin-actions-row">
                <button
                  type="button"
                  className="pin-cancel-btn"
                  onClick={() => {
                    setShowPinModal(false)
                    setPinError('')
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pin-submit-btn"
                  disabled={pinInput.length !== 4}
                >
                  <ion-icon name="lock-open-outline"></ion-icon>
                  <span>Unlock &amp; Connect Google</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Classroom Portal Footer with mandatory legal links */}
      <footer className="classroom-portal-footer">
        <p>
          &copy; 2026 Jivanaut Test Prep. All rights reserved. &bull;{' '}
          <Link to="/privacy">Privacy Policy</Link> &bull;{' '}
          <Link to="/terms">Terms of Service</Link>
        </p>
      </footer>
    </article>
  )
}

export default ClassroomPortal

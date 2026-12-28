package com.yd.githubprofiles.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable

private val DarkColors = darkColorScheme(
  primary = BrandBlue,
  onPrimary = SurfaceLight,
  background = BackgroundDark,
  onBackground = OnBackgroundDark,
  surface = SurfaceDark,
  onSurface = OnBackgroundDark,
  surfaceVariant = SurfaceVariantDark,
  onSurfaceVariant = MutedDark,
  outline = MutedDark,
  error = Danger,
  onError = SurfaceLight,
)

private val LightColors = lightColorScheme(
  primary = BrandBlueLight,
  onPrimary = SurfaceLight,
  background = BackgroundLight,
  onBackground = OnBackgroundLight,
  surface = SurfaceLight,
  onSurface = OnBackgroundLight,
  surfaceVariant = SurfaceVariantLight,
  onSurfaceVariant = MutedLight,
  outline = MutedLight,
  error = Danger,
  onError = SurfaceLight,
)

@Composable
fun YdGithubProfilesTheme(
  darkTheme: Boolean = isSystemInDarkTheme(),
  content: @Composable () -> Unit,
) {
  MaterialTheme(
    colorScheme = if (darkTheme) DarkColors else LightColors,
    typography = AppTypography,
    content = content,
  )
}

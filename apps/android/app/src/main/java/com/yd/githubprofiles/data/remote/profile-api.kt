package com.yd.githubprofiles.data.remote

import com.yd.githubprofiles.data.model.ProfilesResponse
import retrofit2.http.GET

/** 后端 REST 接口（GET /profiles）。 */
interface ProfileApi {
  @GET("profiles")
  suspend fun getProfiles(): ProfilesResponse
}
